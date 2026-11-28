"""认证接口：登录 / 退出、CSRF 令牌、当前用户、用户管理、改密、忘记密码、安全问题恢复、
个人资料、头像上传、登录会话管理。

安全要点（GB/T 22239 身份鉴别 / 访问控制 / 安全审计）：
- 登录凭据存放于 HttpOnly + SameSite=Strict Cookie，前端脚本无法读取
- 密码 bcrypt 加盐哈希存储，设置 / 修改时强制强口令策略
- 连续登录失败锁定账号，登录 / 恢复 / 忘记密码接口按 IP 限流
- 管理员级账号只能从内网登录与使用
- 登录成功 / 失败 / 锁定 / 权限变更等关键操作写入审计日志
"""
import hashlib
import json
import logging
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from sqlalchemy import delete as sa_delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import ctx_uid, log_action
from app.core.bizcode import BizCode
from app.core.brute_force import (
    BREAK_GLASS_POLICY,
    NORMAL_POLICY,
    check as bf_check,
    record_failure as bf_record_failure,
    reset as bf_reset,
)
from app.core.config import get_settings
from app.core.csrf import (
    CSRF_COOKIE,
    SESSION_COOKIE,
    cookie_secure,
    new_csrf_token,
    origin_allowed,
    set_csrf_cookie,
)
from app.core.ip_intel import resolve_location_full
from app.core.middleware import get_client_ip
from app.core.password_policy import check_password_strength
from app.core.permissions import PERMISSION_MODULES, require_permission
from app.services.permissions import effective_permission_matrix
from app.core.rate_limit import rate_limit
from app.core.responses import fail, ok
from app.core.security import (
    REMEMBER_DEVICE_DAYS,
    Role,
    bg_session_create,
    bg_session_revoke,
    create_access_token,
    decode_token,
    hash_password,
    is_admin_network,
    is_admin_tier,
    require_role,
    verify_password,
)
from app.db.models import (
    AuditLog,
    LoginSession,
    PasswordResetRequest,
    PasswordResetStatus,
    CustomRole,
    UserCustomRole,
    SystemSetting,
    User,
    UserSecurityQuestion,
    UserRole,
)
from app.db.session import async_session, get_db
from app.utils.crud import paginate
from app.core.kv import get_kv
from app.core.mailer import is_configured as mailer_configured, send_email
from app.schemas.auth import (
    AvatarUploadOut,
    BannerUploadOut,
    ChangePasswordRequest,
    ForgotPasswordRequest,
    ForgotPasswordResetRequest,
    ForgotPasswordSendCodeRequest,
    LoginRequest,
    LoginResponse,
    Login2FAVerifyRequest,
    Login2FAResendRequest,
    LoginSessionOut,
    PasswordResetBatchRequest,
    PasswordResetHandleRequest,
    PasswordResetOut,
    ProfileUpdate,
    RecoverRequest,
    RegisterOut,
    RegisterRequest,
    RegisterSendCodeRequest,
    SecurityQuestionOutItem,
    SecurityQuestionsOut,
    SecurityQuestionsSetupRequest,
    UserCreate,
    UserOut,
    UserUpdate,
    UsersBatchUpdate,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])
from app.services.email_alias import email_hash as _email_hash, is_placeholder_email as _placeholder_email
from app.services.security_questions import security_answer_digest, validate_preset_questions


# 对外统一防信息泄露文案（响应壳 message.params.detail）；真实原因仅写入审计日志
_LOGIN_DENIED = {"detail": "用户名或密码错误"}
# 管理员来源 IP 白名单（ADMIN_TRUSTED_IPS 非空且未命中）时的对外提示
_SOURCE_DENIED = {"detail": "请求来源不合法"}
_INIT_REQUIRED = {"detail": "系统尚未完成初始化，请使用应急账号登录后台完成初始化向导"}
settings = get_settings()
logger = logging.getLogger("gdueca.auth")


def _log(db: AsyncSession, ctx_or_uid, action: str, detail: str | None, ip: str | None):
    """统一审计写入：ctx_or_uid 支持 ctx dict（自动区分 Break-Glass）/ int / None。"""
    log_action(db, ctx_or_uid, action, detail, ip=ip)


def _bg_login_detail(extra: dict) -> str:
    """Break-Glass 登录审计标记：来源校验已豁免（origin_skipped），供事后排查。"""
    return json.dumps({"break_glass_login": True, "origin_skipped": True, **extra},
                      ensure_ascii=False)


def _reject_break_glass(user: dict) -> None:
    """Break-Glass 应急账号不适用个人自服务功能（无 user_id，无个人资料/设备列表）。"""
    if user.get("break_glass"):
        raise HTTPException(status_code=403, detail="应急账号不适用个人自服务功能")


def _now() -> datetime:
    """数据库统一存 naive UTC。"""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _require_strong_password(password: str, username: str | None, email: str | None) -> None:
    reason = check_password_strength(password, username, email)
    if reason:
        raise HTTPException(status_code=400, detail=reason)


async def _revoke_user_sessions(db: AsyncSession, user_id: int, keep_jti: str | None = None) -> None:
    """撤销用户全部登录会话（改密 / 重置 / 停用后强制其他设备重新登录）。"""
    stmt = (
        update(LoginSession)
        .where(LoginSession.user_id == user_id, LoginSession.revoked.is_(False))
        .values(revoked=True, revoked_at=_now())
    )
    if keep_jti:
        stmt = stmt.where(LoginSession.session_id != keep_jti)
    await db.execute(stmt)


# ---------- User-Agent 解析（无第三方依赖） ----------
def parse_user_agent(ua: str | None) -> tuple[str, str]:
    """解析 User-Agent → (device_name 设备名称, device_model 设备型号)。

    device_name 例: "Chrome 129 · Windows"
    device_model 例: "Windows 10/11 桌面" / "iPhone" / "22081212C (Android 13)"
    """
    if not ua:
        return ("未知设备", "未知")
    s = ua

    # 浏览器（按优先级：Edge > Opera > Chrome > Firefox > Safari > IE）
    browser, browser_ver = "未知浏览器", ""
    for pattern, name in (
        (r"Edg(?:e|A|iOS)?/([\d.]+)", "Edge"),
        (r"OPR/([\d.]+)", "Opera"),
        (r"Chrome/([\d.]+)", "Chrome"),
        (r"Firefox/([\d.]+)", "Firefox"),
        (r"Version/([\d.]+).*Safari", "Safari"),
        (r"MSIE ([\d.]+)", "Internet Explorer"),
    ):
        m = re.search(pattern, s)
        if m:
            browser, browser_ver = name, m.group(1).split(".")[0]
            break

    # 操作系统 / 设备型号
    os_name, model = "未知系统", "桌面设备"
    if "iPhone" in s:
        os_name, model = "iOS", "iPhone"
    elif "iPad" in s:
        os_name, model = "iPadOS", "iPad"
    elif "Android" in s:
        m = re.search(r"Android ([\d.]+)", s)
        os_name = f"Android {m.group(1)}" if m else "Android"
        # UA 形如 "(Linux; Android 13; 22081212C Build/...)"
        m2 = re.search(r"Android [\d.]+;\s*([^;)]+?)(?:\s+Build/[^;)]*)?\s*[;)]", s)
        model = f"{m2.group(1).strip()} ({os_name})" if m2 else "Android 设备"
    elif "Windows NT 10.0" in s:
        os_name, model = "Windows", "Windows 10/11 桌面"
    elif "Windows NT 6.1" in s:
        os_name, model = "Windows", "Windows 7 桌面"
    elif "Windows" in s:
        os_name, model = "Windows", "Windows 桌面"
    elif "Mac OS X" in s:
        m = re.search(r"Mac OS X ([\d_]+)", s)
        os_name = "macOS" + (f" {m.group(1).replace('_', '.')}" if m else "")
        model = "Mac"
    elif "Linux" in s:
        os_name, model = "Linux", "Linux 桌面"

    device_name = f"{browser} {browser_ver}".strip() + f" · {os_name}"
    return (device_name, model)


# ---------- CSRF 令牌 ----------
@router.get("/csrf")
async def get_csrf_token(request: Request, response: Response):
    """下发 CSRF 令牌：Cookie（HttpOnly）+ 响应体各一份，写请求需在 X-CSRF-Token 头回传。"""
    token = request.cookies.get(CSRF_COOKIE)
    if not token or not re.fullmatch(r"[A-Za-z0-9_\-]{32,128}", token):
        token = new_csrf_token()
    set_csrf_cookie(response, request, token)
    return {"csrf_token": token}


# ---------- 公开注册（P0） ----------
# 强制 role=member：公开注册永远不能产生管理员账号，admin 只能由现有管理员后台创建或升级
@router.post(
    "/register/send-code",
    dependencies=[Depends(rate_limit("register-send-code", limit=5, window_seconds=3600))],
)
async def register_send_code(
    req: RegisterSendCodeRequest,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """注册第一步：向待注册邮箱发送 6 位验证码。

    V0.5.8：邮箱占用是本步的显式校验项（向导需提示用户换邮箱），
    因此「邮箱已被使用」直接明确返回，不做模糊化处理。
    V0.5.9：
    - 同一邮箱 60 秒最多发送 1 次（冷却未到返回 ok:false，不再误报 ok:true）；
    - 同一 IP 1 分钟最多 3 次（KV/Redis 计数，多 worker 共享）；
    - 验证码有效期固定 5 分钟（EMAIL_CODE_TTL_SECONDS=300）。
    V0.6.0（Issue5）：邮件改为同步投递并等待结果，发送失败明确返回 ok:false；
    冷却键与验证码仅在发送成功后写入，失败不锁重发。
    验证码 KV 存 SHA-256，SMTP 未配置视为发送失败（绝不经响应回传验证码）。
    """
    client_ip = get_client_ip(request) or "unknown"
    email = str(req.email).strip()
    kv = get_kv()

    # 同一 IP 1 分钟最多 3 次（写入 KV/Redis；键首次创建时挂 60 秒过期）
    ip_key = f"regcode:ip:{client_ip}"
    ip_hits = await kv.incrby(ip_key, 1)
    if ip_hits == 1:
        await kv.expire(ip_key, 60)
    if ip_hits > 3:
        return {"ok": False, "message": "请求过于频繁，请稍后再试"}

    if _placeholder_email(email):
        return {"ok": False, "message": "请输入有效的邮箱地址"}
    dup = (await db.execute(
        select(User).where(User.email == email)
    )).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(status_code=400, detail="邮箱已被使用")

    # 开发环境免真实邮件：前端收到 dev_bypass 后直接进入下一步。
    # 生产环境不进入此分支，验证码校验逻辑完全保留。
    if settings.is_dev:
        async with async_session() as s:
            _log(s, None, "register.code_bypass", f"email_hash:{_email_hash(email)[:12]}", client_ip)
            await s.commit()
        return {
            "ok": True,
            "message": "开发环境：已跳过邮箱验证码，直接进入下一步",
            "dev_bypass": True,
        }

    ehash = _email_hash(email)
    sent_key = f"regcode:sent:{ehash}"
    code_key = f"regcode:code:{ehash}"
    att_key = f"regcode:att:{ehash}"
    # 同一邮箱 60 秒最多 1 次：冷却未到明确 ok:false
    if await kv.exists(sent_key):
        return {"ok": False, "message": "验证码发送间隔未到，请稍后再试"}

    code = f"{secrets.randbelow(1000000):06d}"
    body = (
        "您正在注册 GDUE-CA 账号。\n\n"
        f"验证码：{code}\n"
        f"{max(settings.EMAIL_CODE_TTL_SECONDS // 60, 1)} 分钟内有效，"
        "请勿泄露给他人。若非本人操作，请忽略本邮件。\n"
    )

    # 同步投递并等待结果（mailer 内部已捕获全部异常，失败仅返回 False）
    sent = await send_email(email, "GDUE-CA 注册验证码", body)
    async with async_session() as s:
        _log(s, None, "register.code_sent",
             f"email_hash:{ehash[:12]} sent:{sent} smtp:{mailer_configured()}", client_ip)
        await s.commit()
    if not sent:
        logger.warning("注册验证码发送失败（SMTP未配置或投递失败）邮箱=%s", email)
        return {"ok": False, "message": "邮件发送失败，请稍后重试"}

    # 发送成功才写冷却与验证码：失败不锁重发
    await kv.set(sent_key, "1", ttl_seconds=settings.EMAIL_CODE_RESEND_INTERVAL_SECONDS)
    await kv.setex(code_key, settings.EMAIL_CODE_TTL_SECONDS,
                   hashlib.sha256(code.encode()).hexdigest())
    await kv.setex(att_key, settings.EMAIL_CODE_TTL_SECONDS, "0")
    return {"ok": True, "message": "验证码已发送，请查收"}


@router.get(
    "/register/check-username",
    dependencies=[Depends(rate_limit("register-check-username", limit=30, window_seconds=60))],
)
async def register_check_username(
    username: str = Query(min_length=2, max_length=64),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """注册第二步：用户名占用实时检查（available=True 表示可用）。"""
    dup = (await db.execute(
        select(User.id).where(User.username == username).limit(1)
    )).first()
    return {"available": dup is None}


async def _consume_register_code(db: AsyncSession, email: str, code: str) -> None:
    """核销注册邮箱验证码（一次性）：错误/过期/尝试超限统一 400 模糊提示。"""
    ehash = _email_hash(email)
    kv = get_kv()
    code_key = f"regcode:code:{ehash}"
    att_key = f"regcode:att:{ehash}"
    raw = await kv.get(code_key)
    if not raw:
        raise HTTPException(status_code=400, detail="验证码无效或已过期")
    attempts = await kv.incrby(att_key, 1)
    if attempts > settings.EMAIL_CODE_MAX_ATTEMPTS:
        await kv.delete(code_key, att_key)
        raise HTTPException(status_code=400, detail="验证码无效或已过期")
    if raw != hashlib.sha256(code.encode()).hexdigest():
        raise HTTPException(status_code=400, detail="验证码无效或已过期")
    await kv.delete(code_key, att_key, f"regcode:sent:{ehash}")


@router.post(
    "/register",
    response_model=RegisterOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("register", limit=5, window_seconds=3600))],
)
async def register(
    req: RegisterRequest,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    # 系统初始化门禁：未完成初始化向导时关闭公开注册
    ss = await db.get(SystemSetting, 1)
    if ss and not ss.system_initialized:
        return fail(BizCode.SYSTEM_NOT_INITIALIZED, params=_INIT_REQUIRED)
    dup = (await db.execute(
        select(User).where(User.username == req.username)
    )).scalar_one_or_none()
    if dup:
        raise HTTPException(status_code=400, detail="用户名已存在")
    email = str(req.email).strip()
    dup_email = (await db.execute(
        select(User).where(User.email == email)
    )).scalar_one_or_none()
    if dup_email:
        raise HTTPException(status_code=400, detail="邮箱已被使用")
    # 邮箱验证码核销（第一步发码，一次性，验证通过即作废）。
    # 开发环境跳过真实邮件，因此也跳过核销；生产环境保持严格校验。
    if not settings.is_dev:
        await _consume_register_code(db, email, req.code)
    else:
        _log(db, None, "register.code_bypass_consume", f"email_hash:{_email_hash(email)[:12]}",
             get_client_ip(request))
    u = User(
        username=req.username,
        email=email,
        password_hash=hash_password(req.password),
        role=UserRole.MEMBER,
        display_name=req.display_name,
        # real_name/student_id 属学生身份信息，注册时不采集，由用户后续在个人资料/实名流程补全
        real_name=req.display_name,
        student_id="",
        phone=req.phone or "",
        must_change_password=False,
        # 注册时已设 3 个安全问题，清零补设标记
        must_set_security_questions=False,
    )
    db.add(u)
    await db.flush()
    # 预设问题合法性校验（题库 DB 化：历史 key 或启用题库文本）
    await validate_preset_questions(db, req.security_questions)
    # 写入 3 个安全问题（规范化 + bcrypt 哈希）
    for item in req.security_questions:
        db.add(UserSecurityQuestion(
            user_id=u.id,
            question=item.question,
            answer_hash=hash_password(security_answer_digest(item.answer)),
            position=item.position,
            is_custom=item.is_custom,
        ))
    _log(db, u.id, "user.register", f"user:{u.id}", get_client_ip(request))
    await db.commit()
    return RegisterOut(username=u.username, display_name=u.display_name)


# ---------- V0.6.0 Issue7：陌生 IP/设备邮箱二次验证（2FA）辅助 ----------
# 设备信任键 TTL：30 天硬顶（与「记住此设备」周期一致）
LOGIN_2FA_TRUST_TTL_SECONDS = 30 * 86400
# 单个验证码最大尝试次数，超过即作废（须重新走登录流程获取新码）
LOGIN_2FA_MAX_ATTEMPTS = 5


def _login2fa_trust_key(uid: str, fingerprint: str | None, client_ip: str | None) -> str:
    """设备信任键：uid + (浏览器指纹|IP) 摘要；指纹/IP 任一变化即视为陌生环境。"""
    digest = hashlib.sha256(f"{fingerprint or '-'}|{client_ip or '-'}".encode()).hexdigest()[:32]
    return f"login2fa:trusted:{uid}:{digest}"


def _mask_email(email: str) -> str:
    """邮箱打码（2FA 提示用）：保留前 1-2 位与域名，如 ab***@example.com。"""
    local, _, domain = email.partition("@")
    if len(local) <= 2:
        return f"{local[:1]}*@{domain}"
    return f"{local[:2]}***@{domain}"


async def _login2fa_cooldown(kv, uid: str) -> int:
    """距离可重发还剩多少秒（0 = 可立即发送）。

    login2fa:sent:{uid} 存发送时刻（Unix 秒），据此推算剩余冷却；旧格式值（"1"）无法推算，按整段冷却处理。
    """
    raw = await kv.get(f"login2fa:sent:{uid}")
    if raw is None:
        return 0
    interval = settings.EMAIL_CODE_RESEND_INTERVAL_SECONDS
    try:
        left = interval - (int(time.time()) - int(raw))
    except ValueError:
        return interval
    return max(0, min(interval, left))


async def _send_login2fa_code(uid: str, email: str, kv) -> bool:
    """生成 6 位登录二次验证码并同步投递邮件；成功才写 KV（验证码只存 SHA-256）。

    KV：login2fa:code:{uid}=sha256(码)、login2fa:att:{uid}=尝试计数、
    login2fa:sent:{uid}=发送时刻（Unix 秒），兼作重发冷却（EMAIL_CODE_RESEND_INTERVAL_SECONDS）。
    新码直接覆盖旧码，旧码随之失效。
    """
    code = f"{secrets.randbelow(1000000):06d}"
    body = (
        "检测到您的 GDUE-CA 账号正在通过新设备或新网络环境登录。\n\n"
        f"登录验证码：{code}\n"
        f"{max(settings.EMAIL_CODE_TTL_SECONDS // 60, 1)} 分钟内有效。\n"
        "若非本人操作，请立即修改密码并检查账号安全。\n"
    )
    sent = await send_email(email, "GDUE-CA 登录二次验证", body)
    if not sent:
        return False
    ttl = settings.EMAIL_CODE_TTL_SECONDS
    await kv.setex(f"login2fa:code:{uid}", ttl, hashlib.sha256(code.encode()).hexdigest())
    await kv.setex(f"login2fa:att:{uid}", ttl, "0")
    await kv.set(f"login2fa:sent:{uid}", str(int(time.time())),
                 ttl_seconds=settings.EMAIL_CODE_RESEND_INTERVAL_SECONDS)
    return True


async def _login2fa_challenge(
    db: AsyncSession, user: User, fingerprint: str | None, client_ip: str | None,
) -> LoginResponse | Response:
    """陌生 IP/设备 2FA 门禁（密码校验通过后调用）。

    返回值：
    - None：设备已信任（30 天内同指纹+IP 登录过）、账号无绑定邮箱、或邮件通道未配置
      （验证码无法投递，放行并记审计+告警），调用方继续建立会话；
    - LoginResponse(requires_2fa=True)：已下发邮箱验证码挑战，会话未建立；
    - Response（fail JSON，LOGIN_2FA_SEND_FAILED）：通道已配置但发信失败，提示验证码发送失败。
    """
    uid = str(user.id)
    kv = get_kv()
    if await kv.exists(_login2fa_trust_key(uid, fingerprint, client_ip)):
        return None
    user_email = (user.email or "").strip()
    if not user_email:
        log_action(db, user.id, "login2fa.skipped_no_email", None, client_ip)
        return None
    # 邮件通道未配置（SMTP_HOST / GRAPH_* 缺失）→ 验证码无处投递，2FA 无法完成：
    # 直接放行并记审计 + 告警，避免未配置邮件的部署初始化后被整体锁死无法登录；
    # 配置邮件通道后，本分支不再命中，行为与既有实现完全一致。
    if not mailer_configured():
        log_action(db, user.id, "login2fa.skipped_mail_unconfigured", None, client_ip)
        logger.warning(
            "登录二次验证跳过：邮件通道未配置，验证码无法投递（账号=%s）", user.username)
        return None
    # 每次密码登录都发新码；仅在重发冷却内且旧码仍有效时沿用旧码（避免连点登录刷邮件）。
    cooldown = await _login2fa_cooldown(kv, uid)
    code_sent = not (cooldown > 0 and await kv.exists(f"login2fa:code:{uid}"))
    if code_sent:
        if not await _send_login2fa_code(uid, user_email, kv):
            # 通道已配置但发信失败（临时故障）：与「凭据错误」区分文案，避免误导为密码问题
            log_action(db, user.id, "login2fa.send_failed", None, client_ip)
            return fail(BizCode.LOGIN_2FA_SEND_FAILED)
        cooldown = settings.EMAIL_CODE_RESEND_INTERVAL_SECONDS
    log_action(db, user.id, "login2fa.code_sent" if code_sent else "login2fa.code_reused",
               f"ip:{client_ip} fp:{(fingerprint or '-')[:16]}", client_ip)
    return LoginResponse(
        role=Role(user.role.value),
        csrf_token="",  # 会话未建立，空占位；verify 成功后下发真实令牌
        username=user.username,
        requires_2fa=True,
        email_masked=_mask_email(user_email),
        code_sent=code_sent,
        resend_after=cooldown,
    )


async def _create_session_response(
    *,
    db: AsyncSession,
    request: Request,
    response: Response,
    user: User,
    remember_device: bool,
    client_ip: str,
    ua: str,
    fingerprint: str | None,
    now,
    ss: "SystemSetting | None",
) -> LoginResponse:
    """登录会话建立（login 与 2FA verify 共用）：阶梯计数清零 + LoginSession 落库
    + 会话 Cookie/CSRF 下发 + 审计。调用方须已完成全部安全校验。"""
    uid = str(user.id)
    dims = {"ip": client_ip, "fp": fingerprint}
    # 仅本账号成功才清零本账号两套维度的计数与惩罚阶段
    await bf_reset(NORMAL_POLICY, uid, dims)
    user.last_login_at = now

    # 记住此设备 → 硬顶 30 天；否则沿用 JWT_EXPIRE_HOURS
    if remember_device:
        expires_delta = timedelta(days=REMEMBER_DEVICE_DAYS)
    else:
        expires_delta = timedelta(hours=settings.JWT_EXPIRE_HOURS)

    # 创建登录会话记录（设备 / IP / 登录地点 / UA）
    global_timeout_minutes = ss.session_idle_timeout_minutes if ss else 30

    device_name, device_model = parse_user_agent(ua)
    loc_zh, loc_en = await resolve_location_full(client_ip)
    sid = uuid.uuid4().hex
    db.add(LoginSession(
        user_id=user.id,
        session_id=sid,
        device_name=device_name[:128],
        device_model=device_model[:128],
        user_agent=ua[:512],
        ip=client_ip,
        location_zh=loc_zh[:128] if loc_zh else None,
        location_en=loc_en[:128] if loc_en else None,
        remember_device=remember_device,
        login_at=now,
        last_active_at=now,
        # 非记住设备：expires_at = now + 全局配置空闲超时（分钟）
        # 记住设备：expires_at = now + 30天硬顶
        expires_at=now + (timedelta(days=REMEMBER_DEVICE_DAYS) if remember_device else timedelta(minutes=global_timeout_minutes)),
    ))
    token = create_access_token(str(user.id), Role(user.role.value), sid, expires_delta)
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(expires_delta.total_seconds()) if remember_device else None,
        httponly=True,
        secure=cookie_secure(request),
        samesite=settings.COOKIE_SAMESITE.strip().lower() or "strict",
        path="/",
    )
    # 登录后轮换 CSRF 令牌，防止会话固定
    csrf_token = new_csrf_token()
    set_csrf_cookie(response, request, csrf_token)
    _log(db, user.id, "login", f"session:{sid[:8]} device:{device_model}", client_ip)
    return LoginResponse(
        role=Role(user.role.value),
        csrf_token=csrf_token,
        username=user.username,
        must_change_password=user.must_change_password,
        realname_verified=user.realname_verified,
        must_set_security_questions=user.must_set_security_questions,
    )


# ---------- 登录 ----------
@router.post(
    "/login",
    response_model=LoginResponse,
    dependencies=[Depends(rate_limit("login", limit=10, window_seconds=60))],
)
async def login(
    req: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """登录：Break-Glass 应急账号与普通账号双轨。

    防信息泄露（需求硬性规定）：无论密码错误 / 防爆破封禁 / 应急账号停用 /
    外网拒绝 / 账号不存在，对外一律返回 BizCode.LOGIN_BLOCKED（401，
    「用户名或密码错误」）；真实原因仅写入审计日志。剩余封禁时长绝不对外暴露。
    """
    if not req.username and not req.email:
        raise HTTPException(status_code=400, detail="必须提供 username 或 email")
    client_ip = get_client_ip(request)
    # 浏览器指纹（前端 canvas+字体+屏幕+UA 生成；客户端可伪造，仅作防爆破附加维度）
    fingerprint = (request.headers.get("x-browser-fingerprint") or "").strip()[:128] or None
    dims = {"ip": client_ip, "fp": fingerprint}
    ua = request.headers.get("user-agent", "") or ""
    now = _now()

    # ================= 来源校验（按账号类型分流） =================
    # Break-Glass 应急账号完全豁免 Origin/Referer 来源校验（反代/CDN 全链路故障时
    # Origin 可能缺失，来源校验会把应急通道锁死）；限流 / 阶梯封禁照常生效，一项不减。
    # 普通账号（含 admin 组普通管理员）照常校验，来源异常拒绝（CSRF 防护不放松）。
    bg_username = settings.SUPER_ADMIN_USERNAME
    is_bg_login = bool(bg_username and req.username and req.username == bg_username)
    account_hint = (req.username or str(req.email) or "")[:64]
    if not is_bg_login and not origin_allowed(request):
        log_action(db, None, "login.origin_blocked", f"account:{account_hint}", client_ip)
        await db.commit()
        return fail(BizCode.CSRF_FAILED, params=_SOURCE_DENIED)

    # ================= Break-Glass 应急账号分支 =================
    # 凭据仅存环境变量，永不查 users 表；限流阶梯按 (账号, 维度) 组合独立计。
    if is_bg_login:
        ctx_bg = {"break_glass": True, "username": bg_username}

        # 1) 阶梯封禁检查（封禁中不做任何其他校验，直接拒绝）
        ban = await bf_check(BREAK_GLASS_POLICY, bg_username, dims)
        if ban:
            log_action(db, ctx_bg, "bg_login.ban_blocked",
                       f"stage:{ban.stage} dim:{ban.dim} permanent:{ban.permanent}", client_ip)
            await db.commit()
            return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

        # 2) 应急账号来源 IP 白名单校验（默认空 = 不限制；外网拒绝不消耗密码尝试）
        if not await is_admin_network(request, db):
            log_action(db, ctx_bg, "bg_login.network_denied", None, client_ip)
            await db.commit()
            return fail(BizCode.LOGIN_BLOCKED, params=_SOURCE_DENIED)

        # 3) 密码校验；错误计入阶梯（即使 SUPER_ADMIN_ENABLED=false 仍计数）
        if not verify_password(req.password, settings.SUPER_ADMIN_PASSWORD_HASH):
            entry = await bf_record_failure(BREAK_GLASS_POLICY, bg_username, bg_username, dims)
            log_action(db, ctx_bg, "bg_login.fail",
                       _bg_login_detail({"reason": "password",
                                         "stage": entry.stage if entry else "-"}), client_ip)
            if entry:
                log_action(db, ctx_bg, "bg_login.ban_triggered",
                           f"stage:{entry.stage} dim:{entry.dim} until:{entry.until or 'permanent'}",
                           client_ip)
            await db.commit()
            return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED, data={"first_ban": True} if entry else None)

        # 4) 应急开关关闭 / 初始化向导已完成（永久停用）：密码正确也拒绝
        ss = await db.get(SystemSetting, 1)
        if not settings.break_glass_enabled or (ss and ss.break_glass_disabled):
            log_action(db, ctx_bg, "bg_login.disabled", None, client_ip)
            await db.commit()
            return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

        # 5) 成功：KV 会话（TTL=全局空闲超时，硬顶不续期，禁止永久会话）+ JWT(bg claim)
        idle_minutes = ss.session_idle_timeout_minutes if ss else 30
        sid = uuid.uuid4().hex
        await bg_session_create(sid, bg_username, client_ip, ua, idle_minutes)
        token = create_access_token(
            bg_username, Role.SUPER_ADMIN, sid,
            timedelta(hours=settings.JWT_EXPIRE_HOURS),
            extra_claims={"bg": True},
        )
        response.set_cookie(
            SESSION_COOKIE, token,
            httponly=True, secure=cookie_secure(request), samesite=settings.COOKIE_SAMESITE.strip().lower() or "strict", path="/",
        )
        csrf_token = new_csrf_token()
        set_csrf_cookie(response, request, csrf_token)
        log_action(db, ctx_bg, "bg_login.success", _bg_login_detail({"session": sid[:8]}), client_ip)
        await db.commit()
        return LoginResponse(
            role=Role.SUPER_ADMIN,
            csrf_token=csrf_token,
            username=bg_username,
            is_break_glass=True,
            must_setup=not (ss.system_initialized if ss else False),
        )

    # ================= 普通账号分支 =================
    user = (await db.execute(
        select(User).where(or_(User.username == req.username, User.email == req.email))
    )).scalar_one_or_none()

    # 系统初始化门禁：未完成初始化向导时，普通账号一律禁止登录（仅 Break-Glass 可用）
    ss = await db.get(SystemSetting, 1)
    if ss and not ss.system_initialized:
        log_action(db, None, "login.init_gate", f"account:{account_hint}", client_ip)
        await db.commit()
        return fail(BizCode.SYSTEM_NOT_INITIALIZED, params=_INIT_REQUIRED)

    if not user:
        # 账号不存在：等价哈希校验防时间侧信道枚举；无 user_id 不进入阶梯计数
        verify_password(req.password, None)
        log_action(db, None, "login.fail", f"account:{account_hint} reason:not_found", client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    uid = str(user.id)

    # 软删除账号（内容回收站中）禁止登录
    if user.is_deleted:
        log_action(db, user.id, "login.deleted_account", f"account:{account_hint}", client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    # 阶梯封禁检查（每 账号×维度 独立计数；A 账号封禁不影响同设备 B 账号）
    ban = await bf_check(NORMAL_POLICY, uid, dims)
    if ban:
        log_action(db, user.id, "login.ban_blocked",
                   f"stage:{ban.stage} dim:{ban.dim} permanent:{ban.permanent}", client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    if not verify_password(req.password, user.password_hash):
        entry = await bf_record_failure(NORMAL_POLICY, uid, user.username, dims)
        log_action(db, user.id, "login.fail",
                   f"account:{account_hint} stage:{entry.stage if entry else '-'}", client_ip)
        if entry:
            log_action(db, user.id, "login.ban_triggered",
                       f"stage:{entry.stage} dim:{entry.dim} until:{entry.until or 'permanent'}",
                       client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED, data={"first_ban": True} if entry else None)

    if not user.is_active:
        log_action(db, user.id, "login.inactive", None, client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    # V0.6.1 需求5：临时账号封禁（举报处罚）——到期自动解除，封禁期内拒绝登录
    if user.ban_until is not None:
        if user.ban_until <= datetime.now(timezone.utc).replace(tzinfo=None):
            user.ban_until = None
        else:
            log_action(db, user.id, "login.temp_banned", None, client_ip)
            await db.commit()
            return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    # 管理员级账号来源 IP 白名单校验（默认空 = 不限制；普通用户不经过此校验）
    if is_admin_tier(Role(user.role.value)) and not await is_admin_network(request, db):
        log_action(db, user.id, "login.denied_network", None, client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_SOURCE_DENIED)

    # ---- V0.6.0 Issue7：陌生 IP/设备邮箱二次验证（Break-Glass 分支不经过此处） ----
    challenge = await _login2fa_challenge(db, user, fingerprint, client_ip)
    if challenge is not None:
        return challenge

    return await _create_session_response(
        db=db, request=request, response=response, user=user,
        remember_device=req.remember_device, client_ip=client_ip, ua=ua,
        fingerprint=fingerprint, now=now, ss=ss,
    )


# ---------- 登录二次验证（V0.6.0 Issue7） ----------
@router.post(
    "/login/2fa/verify",
    response_model=LoginResponse,
    dependencies=[Depends(rate_limit("login2fa-verify", limit=10, window_seconds=60))],
)
async def login_2fa_verify(
    req: Login2FAVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """登录二次验证：校验邮箱验证码，通过后建立会话并写 30 天设备信任键。

    仅接受密码校验通过后下发的验证码（验证码本身即邮箱所有权证明）。
    验证码错误 / 过期 / 无挑战 / 尝试超限一律返回 LOGIN_BLOCKED（401，
    「用户名或密码错误」），不区分具体原因，避免信息泄露。
    """
    if not req.username and not req.email:
        raise HTTPException(status_code=400, detail="必须提供 username 或 email")
    client_ip = get_client_ip(request)
    fingerprint = (request.headers.get("x-browser-fingerprint") or "").strip()[:128] or None
    ua = request.headers.get("user-agent", "") or ""
    now = _now()
    account_hint = (req.username or str(req.email) or "")[:64]

    # 来源校验与 /login 同策略（此端点仅服务普通账号，无 BG 豁免场景）
    if not origin_allowed(request):
        log_action(db, None, "login2fa.verify_origin_blocked", f"account:{account_hint}", client_ip)
        await db.commit()
        return fail(BizCode.CSRF_FAILED, params=_SOURCE_DENIED)

    user = (await db.execute(
        select(User).where(or_(User.username == req.username, User.email == req.email))
    )).scalar_one_or_none()
    if not user or user.is_deleted or not user.is_active:
        log_action(db, None, "login2fa.verify_fail",
                   f"account:{account_hint} reason:no_account", client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    uid = str(user.id)
    kv = get_kv()
    code_key = f"login2fa:code:{uid}"
    att_key = f"login2fa:att:{uid}"
    raw = await kv.get(code_key)
    if not raw:
        log_action(db, user.id, "login2fa.verify_fail",
                   f"account:{account_hint} reason:no_challenge", client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    attempts = await kv.incrby(att_key, 1)
    if attempts > LOGIN_2FA_MAX_ATTEMPTS:
        await kv.delete(code_key, att_key)
        log_action(db, user.id, "login2fa.verify_fail",
                   f"account:{account_hint} reason:attempts_exhausted", client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    if hashlib.sha256(req.code.encode()).hexdigest() != raw:
        log_action(db, user.id, "login2fa.verify_fail",
                   f"account:{account_hint} reason:code attempts:{attempts}", client_ip)
        await db.commit()
        return fail(BizCode.LOGIN_BLOCKED, params=_LOGIN_DENIED)

    # 通过：核销验证码 + 写 30 天设备信任键 + 建立会话
    await kv.delete(code_key, att_key)
    await kv.set(
        _login2fa_trust_key(uid, fingerprint, client_ip), "1",
        ttl_seconds=LOGIN_2FA_TRUST_TTL_SECONDS,
    )
    log_action(db, user.id, "login2fa.verify_ok",
               f"ip:{client_ip} fp:{(fingerprint or '-')[:16]}", client_ip)
    ss = await db.get(SystemSetting, 1)
    return await _create_session_response(
        db=db, request=request, response=response, user=user,
        remember_device=req.remember_device, client_ip=client_ip, ua=ua,
        fingerprint=fingerprint, now=now, ss=ss,
    )


@router.post(
    "/login/2fa/resend",
    dependencies=[Depends(rate_limit("login2fa-resend", limit=3, window_seconds=60))],
)
async def login_2fa_resend(
    req: Login2FAResendRequest,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """重发登录二次验证码：60 秒冷却；无活跃挑战 / 账号异常时模糊拒绝。"""
    if not req.username and not req.email:
        raise HTTPException(status_code=400, detail="必须提供 username 或 email")
    client_ip = get_client_ip(request)
    account_hint = (req.username or str(req.email) or "")[:64]
    if not origin_allowed(request):
        log_action(db, None, "login2fa.resend_origin_blocked", f"account:{account_hint}", client_ip)
        await db.commit()
        return {"ok": False, "message": "请求来源不合法"}

    user = (await db.execute(
        select(User).where(or_(User.username == req.username, User.email == req.email))
    )).scalar_one_or_none()
    user_email = (user.email or "").strip() if user else ""
    if not user or user.is_deleted or not user.is_active or not user_email:
        # 模糊返回，避免借本端点探测账号是否存在 / 是否绑定邮箱
        log_action(db, user.id if user else None, "login2fa.resend_fail",
                   f"account:{account_hint}", client_ip)
        await db.commit()
        return {"ok": False, "message": "发送失败，请稍后重试"}

    uid = str(user.id)
    kv = get_kv()
    if not await kv.exists(f"login2fa:code:{uid}"):
        # 无待验证挑战（未走密码步骤 / 已过期）：不重发
        log_action(db, user.id, "login2fa.resend_fail",
                   f"account:{account_hint} reason:no_challenge", client_ip)
        await db.commit()
        return {"ok": False, "message": "发送失败，请稍后重试"}
    cooldown = await _login2fa_cooldown(kv, uid)
    if cooldown > 0:
        return {"ok": False, "message": "验证码发送间隔未到，请稍后再试", "resend_after": cooldown}

    sent = await _send_login2fa_code(uid, user_email, kv)
    if not sent:
        log_action(db, user.id, "login2fa.resend_send_failed", None, client_ip)
        await db.commit()
        return {"ok": False, "message": "邮件发送失败，请稍后重试", "resend_after": 0}
    log_action(db, user.id, "login2fa.resend_ok", None, client_ip)
    return {"ok": True, "message": "验证码已重新发送，请查收",
            "resend_after": settings.EMAIL_CODE_RESEND_INTERVAL_SECONDS}


# ---------- 退出登录 ----------
@router.post("/logout")
async def logout(request: Request, response: Response, db: AsyncSession = Depends(get_db, scope="function")):
    """撤销当前会话并清除 Cookie；登录态已失效时也能安全调用。

    Break-Glass 会话：删除 KV 会话条目并写审计（操作者 [BREAK_GLASS_ESCAPE]）。
    """
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        try:
            payload = decode_token(token)
        except HTTPException:
            payload = {}
        jti = payload.get("jti")
        if jti:
            if payload.get("bg") is True:
                await bg_session_revoke(jti)
                log_action(db, {"break_glass": True, "username": str(payload.get("sub", ""))},
                           "bg_logout", f"session:{jti[:8]}", get_client_ip(request))
                await db.commit()
            else:
                sess = (await db.execute(
                    select(LoginSession).where(LoginSession.session_id == jti)
                )).scalar_one_or_none()
                if sess and not sess.revoked:
                    sess.revoked = True
                    sess.revoked_at = _now()
                    _log(db, sess.user_id, "logout", f"session:{jti[:8]}", get_client_ip(request))
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


# ---------- 心跳：保持会话活跃（前端可见时定时调用） ----------
@router.get("/heartbeat")
async def heartbeat(user: dict = Depends(require_role(Role.MEMBER, allow_pending_password_change=True))):
    return {"ok": True}


# ---------- 当前用户 ----------
@router.get("/me", response_model=UserOut)
async def me(
    user: dict = Depends(require_role(Role.MEMBER, allow_pending_password_change=True, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    # Break-Glass：合成响应（永不查 users 表、不存在任何虚拟库行）
    if user.get("break_glass"):
        ss = await db.get(SystemSetting, 1)
        return UserOut(
            id=0,
            uid="BG",
            username=user["username"],
            email="",
            role=Role.SUPER_ADMIN,
            is_active=True,
            student_id="",
            real_name=user["username"],
            phone="",
            is_break_glass=True,
            must_setup=not (ss.system_initialized if ss else False),
            created_at=_now(),
        )
    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    out = UserOut.model_validate(u)
    # V0.6.3 需求7：回填所有自定义角色组 + 三态合并后的有效权限矩阵
    group_rows = (await db.execute(
        select(CustomRole.id, CustomRole.name, CustomRole.permissions)
        .join(UserCustomRole, UserCustomRole.role_id == CustomRole.id)
        .where(UserCustomRole.user_id == u.id, CustomRole.builtin_key.is_(None))
    )).all()
    out.custom_role_ids = [r[0] for r in group_rows]
    group_perms = [r[2] for r in group_rows if isinstance(r[2], dict)]
    if u.role != UserRole.SUPER_ADMIN:
        custom_perms: dict | None = None
        builtin_perms: dict | None = None
        if u.custom_role_id:
            cr = await db.get(CustomRole, u.custom_role_id)
            if cr is not None:
                out.custom_role_name = cr.name
                custom_perms = cr.permissions or {}
        if not group_perms and custom_perms is None:
            cr = (await db.execute(
                select(CustomRole).where(CustomRole.builtin_key == u.role.value)
            )).scalar_one_or_none()
            builtin_perms = (cr.permissions if cr else None)
        out.role_permissions = effective_permission_matrix(
            u.role.value, custom_perms=custom_perms,
            builtin_perms=builtin_perms, group_perms=group_perms,
            overrides=u.permission_overrides,
        )
    return out


# ---------- 个人资料 ----------
AVATAR_MAX_SIZE = 5 * 1024 * 1024  # 压缩后落盘上限 5MB
AVATAR_RAW_MAX_SIZE = 15 * 1024 * 1024  # 原始上传上限：大图先压缩，压缩后仍超限才拒绝
AVATAR_DIR = Path("uploads/avatars")
# 个人主页封面（V0.5.5 §9.3）：与头像同一套压缩/格式校验，尺寸更宽松
BANNER_DIR = Path("uploads/banners")


def _sniff_image(data: bytes) -> str | None:
    """按文件头魔数识别图片类型（不信任客户端声明的 Content-Type / 扩展名）。"""
    from app.core.images import sniff_image_ext

    return sniff_image_ext(data)


@router.get("/profile", response_model=UserOut)
async def get_profile(
    user: dict = Depends(require_role(Role.MEMBER, allow_pending_password_change=True, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """获取当前用户完整资料。"""
    _reject_break_glass(user)
    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    return u


@router.put("/me", response_model=UserOut)
@router.put("/profile", response_model=UserOut)
async def update_profile(
    req: ProfileUpdate,
    request: Request,
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """更新个人资料：显示名称、真实姓名、手机号、学号。"""
    _reject_break_glass(user)
    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")

    # V0.6.1 需求5：用户名注册确认后永久不可修改（数据库 + 后端双重约束）
    if req.username is not None and req.username != u.username:
        raise HTTPException(status_code=400, detail="用户名不可修改")
    if req.display_name is not None:
        u.display_name = req.display_name
    if req.real_name is not None:
        u.real_name = req.real_name
    if req.phone is not None:
        u.phone = req.phone
    # ---- Module D：学校资料双重拦截（前端隐藏输入框 + 后端强制校验） ----
    # 未通过学校身份验证（identity_school_verified=false）的账号拒绝写入学校相关字段。
    school_ids = (req.college_id, req.major_id, req.grade_id, req.class_id)
    school_ids_provided = any(v is not None for v in school_ids)
    if req.student_id is not None and not u.identity_school_verified:
        raise HTTPException(status_code=403, detail="学校身份未通过验证，不能修改学号")
    if school_ids_provided:
        if not u.identity_school_verified:
            raise HTTPException(status_code=403, detail="学校身份未通过验证，不能修改学校资料")
        # 四个 ID 必须成组提交
        if any(v is None for v in school_ids):
            raise HTTPException(status_code=400, detail="学校资料必须完整提交学院、年级、专业、班级")
        # 整套组合严格校验（存在 + 启用 + 层级一致；复用学校验证校验逻辑）
        from app.api.school_verify import _validate_combo
        await _validate_combo(db, req.college_id, req.major_id, req.grade_id, req.class_id)
        u.college_id = req.college_id
        u.major_id = req.major_id
        u.grade_id = req.grade_id
        u.class_id = req.class_id
    if req.student_id is not None:
        # 已验证用户自行修改学号：11 位格式 + 年份区间（服务端时间）在这里一次性判定；
        # 写库存规整值，避免 "2555-1202001" 这类输入带分隔符落库
        from app.services.student_identity import require_student_id
        u.student_id = require_student_id(req.student_id).value
    # 时区：空字符串 = 恢复自动探测（存 NULL）；否则校验 IANA 后保存
    if req.timezone is not None:
        tz = req.timezone.strip()
        if tz == "":
            u.timezone = None
        else:
            try:
                from zoneinfo import ZoneInfo
                ZoneInfo(tz)
            except Exception:
                raise HTTPException(status_code=400, detail="无效的 IANA 时区")
            u.timezone = tz
    # 国家 + 省份/城市：空字符串 = 清空（存 NULL）
    if req.country is not None:
        u.country = req.country.strip() or None
    if req.region is not None:
        u.region = req.region.strip() or None

    # —— 标准化地区编码（i18n：只存 code，不存显示文字） ——
    from app.data.geo_data import find_subdivision, get_country

    if req.country_code is not None:
        cc = req.country_code.strip() or None
        if cc is not None:
            if get_country(cc) is None:
                raise HTTPException(status_code=400, detail="无效的国家/地区代码")
            # 国家变更 → 一级/二级行政区必然失效，清空（locality_text 自由文本保留用户可自行清理）
            if cc != u.country_code:
                u.subdiv1_code = None
                u.subdiv2_code = None
        u.country_code = cc
    if req.subdiv1_code is not None:
        s1 = req.subdiv1_code.strip() or None
        if s1 is not None:
            if not u.country_code or find_subdivision(u.country_code, s1) is None:
                raise HTTPException(status_code=400, detail="无效的一级行政区代码")
            # 一级变更 → 二级失效
            if s1 != u.subdiv1_code:
                u.subdiv2_code = None
        u.subdiv1_code = s1
    if req.subdiv2_code is not None:
        s2 = req.subdiv2_code.strip() or None
        if s2 is not None:
            if not u.country_code or find_subdivision(u.country_code, s2) is None:
                raise HTTPException(status_code=400, detail="无效的二级行政区代码")
        u.subdiv2_code = s2
    if req.locality_text is not None:
        u.locality_text = req.locality_text.strip() or None

    # ---- 区域格式（只存编码 / 模式字符串；前端渲染层生效，后端业务逻辑不受影响） ----
    if req.primary_calendar is not None:
        v = req.primary_calendar.strip() or None
        if v is not None and v not in ("gregorian", "chinese", "japanese", "buddhist"):
            raise HTTPException(status_code=400, detail="无效的主日历")
        u.primary_calendar = v
    if req.secondary_calendar is not None:
        v = req.secondary_calendar.strip() or None
        if v is not None and v not in ("chinese", "japanese", "buddhist"):
            raise HTTPException(status_code=400, detail="无效的第二日历")
        u.secondary_calendar = v
    if req.week_first_day is not None:
        v = req.week_first_day.strip() or None
        if v is not None and v not in ("sunday", "monday", "tuesday"):
            raise HTTPException(status_code=400, detail="无效的一周起始日")
        u.week_first_day = v
    if req.date_short_pattern is not None:
        v = req.date_short_pattern.strip() or None
        u.date_short_pattern = v
    if req.date_long_pattern is not None:
        v = req.date_long_pattern.strip() or None
        u.date_long_pattern = v
    if req.time_short_pattern is not None:
        v = req.time_short_pattern.strip() or None
        u.time_short_pattern = v
    if req.time_long_pattern is not None:
        v = req.time_long_pattern.strip() or None
        u.time_long_pattern = v
    # 本地化系统：用户个人偏好（空字符串=恢复跟随系统存 NULL）
    if req.locale is not None:
        v = req.locale.strip() or None
        if v is not None:
            from app.core.locales import validate_locale
            if not validate_locale(v):
                raise HTTPException(status_code=400, detail="无效的界面语言")
        u.locale = v
    if req.region_code is not None:
        v = req.region_code.strip() or None
        if v is not None:
            v = v.upper()
            if len(v) != 2 or not v.isalpha():
                raise HTTPException(status_code=400, detail="无效的区域代码（需 ISO-3166-1 二位）")
        u.region_code = v
    if req.currency is not None:
        v = req.currency.strip() or None
        if v is not None and v.upper() not in ("CNY", "USD", "EUR", "GBP", "JPY", "KRW", "HKD", "SGD", "TWD", "RUB"):
            raise HTTPException(status_code=400, detail="无效的货币单位")
        u.currency = v.upper() if v else v

    # ---- 个人资料扩展字段（Phase 规格补齐） ----
    # gender / bio / theme：空字符串=清空（存 NULL）；schema 层已校验 allowlist
    if req.gender is not None:
        u.gender = req.gender.strip() or None
    if req.birthday is not None:
        u.birthday = req.birthday
    if req.bio is not None:
        u.bio = req.bio.strip() or None
    if req.theme is not None:
        u.theme = req.theme.strip() or None
    # 个人主页封面纯色（V0.5.5 §9.3）：空字符串=恢复系统默认（存 NULL）
    if req.profile_banner_color is not None:
        u.profile_banner_color = req.profile_banner_color.strip() or None
    # profile_privacy：用 exclude_unset 区分「未传」与「显式传 null/空 dict=重置默认」。
    # 传入非空 dict 则合并更新（保留旧值中未提供的键）。
    raw_data = req.model_dump(exclude_unset=True)
    if "profile_privacy" in raw_data:
        if req.profile_privacy:
            old = u.profile_privacy or {}
            new = {**old, **req.profile_privacy}
            u.profile_privacy = new or None
        else:
            u.profile_privacy = None

    _log(db, u.id, "profile.update", None, get_client_ip(request))
    await db.commit()
    await db.refresh(u)
    return u


@router.post("/avatar", response_model=AvatarUploadOut)
async def upload_avatar(
    request: Request,
    file: UploadFile = File(...),
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """上传头像（jpg/png/webp，原始文件最大 15MB）；按文件内容识别类型，拒绝伪装文件；
    统一 80% 质量压缩后存储，压缩结果仍超过 5MB 才拒绝。"""
    _reject_break_glass(user)
    data = await file.read(AVATAR_RAW_MAX_SIZE + 1)
    if len(data) > AVATAR_RAW_MAX_SIZE:
        raise HTTPException(status_code=400, detail="文件大小不能超过 15MB")
    ext = _sniff_image(data)
    if not ext:
        raise HTTPException(status_code=400, detail="仅支持 JPG/PNG/WEBP 格式")

    # P0：图片统一 80% 质量压缩（超 2048px 等比缩放），压缩结果更大时回退原字节
    from app.core.images import compress_image

    data, ext = compress_image(data, ext)
    if len(data) > AVATAR_MAX_SIZE:
        raise HTTPException(status_code=400, detail="压缩后文件仍超过 5MB，请降低分辨率后重试")

    filename = f"{user['user_id']}_{uuid.uuid4().hex}{ext}"
    AVATAR_DIR.mkdir(parents=True, exist_ok=True)
    (AVATAR_DIR / filename).write_bytes(data)

    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")

    # 删除旧头像文件（只允许删除头像目录内的文件）
    if u.avatar_url:
        old_path = (AVATAR_DIR / Path(u.avatar_url).name).resolve()
        if old_path.parent == AVATAR_DIR.resolve() and old_path.exists():
            old_path.unlink(missing_ok=True)

    avatar_url = f"/uploads/avatars/{filename}"
    u.avatar_url = avatar_url
    _log(db, u.id, "avatar.upload", None, get_client_ip(request))
    await db.commit()
    return AvatarUploadOut(avatar_url=avatar_url)


@router.delete("/avatar")
async def reset_avatar(
    request: Request,
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """恢复默认头像：清空 avatar_url 并删除旧头像文件。"""
    _reject_break_glass(user)
    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    if u.avatar_url:
        old_path = (AVATAR_DIR / Path(u.avatar_url).name).resolve()
        if old_path.parent == AVATAR_DIR.resolve() and old_path.exists():
            old_path.unlink(missing_ok=True)
        u.avatar_url = None
        _log(db, u.id, "avatar.reset", None, get_client_ip(request))
        await db.commit()
    return {"ok": True}


# ---------- 个人主页封面（V0.5.5 §9.3） ----------
@router.post("/banner", response_model=BannerUploadOut)
async def upload_banner(
    request: Request,
    file: UploadFile = File(...),
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """上传个人主页封面（jpg/png/webp，原始最大 15MB）；与头像同一套
    魔数识别 + 80% 压缩；压缩后仍超 5MB 拒绝。旧封面文件同步清理。"""
    _reject_break_glass(user)
    data = await file.read(AVATAR_RAW_MAX_SIZE + 1)
    if len(data) > AVATAR_RAW_MAX_SIZE:
        raise HTTPException(status_code=400, detail="文件大小不能超过 15MB")
    ext = _sniff_image(data)
    if not ext:
        raise HTTPException(status_code=400, detail="仅支持 JPG/PNG/WEBP 格式")

    from app.core.images import compress_image

    data, ext = compress_image(data, ext)
    if len(data) > AVATAR_MAX_SIZE:
        raise HTTPException(status_code=400, detail="压缩后文件仍超过 5MB，请降低分辨率后重试")

    filename = f"{user['user_id']}_{uuid.uuid4().hex}{ext}"
    BANNER_DIR.mkdir(parents=True, exist_ok=True)
    (BANNER_DIR / filename).write_bytes(data)

    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")

    # 删除旧封面文件（只允许删除封面目录内的文件）
    if u.profile_banner:
        old_path = (BANNER_DIR / Path(u.profile_banner).name).resolve()
        if old_path.parent == BANNER_DIR.resolve() and old_path.exists():
            old_path.unlink(missing_ok=True)

    banner_url = f"/uploads/banners/{filename}"
    u.profile_banner = banner_url
    _log(db, u.id, "banner.upload", None, get_client_ip(request))
    await db.commit()
    return BannerUploadOut(banner_url=banner_url)


@router.delete("/banner")
async def reset_banner(
    request: Request,
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """恢复默认封面：清空 profile_banner 并删除旧封面文件（纯色设置不受影响）。"""
    _reject_break_glass(user)
    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    if u.profile_banner:
        old_path = (BANNER_DIR / Path(u.profile_banner).name).resolve()
        if old_path.parent == BANNER_DIR.resolve() and old_path.exists():
            old_path.unlink(missing_ok=True)
        u.profile_banner = None
        _log(db, u.id, "banner.reset", None, get_client_ip(request))
        await db.commit()
    return {"ok": True}


# ---------- 修改密码 ----------
@router.post("/change-password")
async def change_password(
    req: ChangePasswordRequest,
    request: Request,
    response: Response,
    user: dict = Depends(require_role(Role.MEMBER, allow_pending_password_change=True, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """已登录改密（个人设置）：强制旧密码，不提供邮箱验证码绕过入口。

    校验顺序（需求固定）：① 旧密码哈希 → ② 新密码强度 → ③ 两次新密码一致。
    默认保留当前设备会话（其余会话全部下线）；取消勾选 = 全部会话（含本机）下线。
    BG 应急账号不适用（无 users 行）；其密码遗忘只能通过环境变量 + 重启重置。
    """
    _reject_break_glass(user)
    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    client_ip = get_client_ip(request)
    fingerprint = (request.headers.get("x-browser-fingerprint") or "").strip()[:128] or None

    # ① 旧密码：与数据库哈希比对，错误直接拒绝（无法跳过）
    if not verify_password(req.old_password, u.password_hash):
        _log(db, u.id, "password_change.fail", '{"method": "old_password"}', client_ip)
        await db.commit()
        raise HTTPException(status_code=400, detail="旧密码错误")
    # ② 新密码强度（全局强密码策略）
    if req.new_password == req.old_password:
        raise HTTPException(status_code=400, detail="新密码不能与旧密码相同")
    _require_strong_password(req.new_password, u.username, u.email)
    # ③ 两次新密码一致（后端二次校验，防御前端绕过）
    if req.new_password != req.confirm_password:
        raise HTTPException(status_code=400, detail="两次输入的新密码不相同")

    u.password_hash = hash_password(req.new_password)
    u.must_change_password = False
    u.password_changed_at = _now()
    if req.keep_current_device:
        # 默认：保留当前设备，其余会话全部下线
        await _revoke_user_sessions(db, u.id, keep_jti=user.get("jti"))
        revoked_scope = "others"
    else:
        # 取消勾选：全部会话（含本机）强制下线，清除本机登录 Cookie
        await _revoke_user_sessions(db, u.id)
        revoked_scope = "all"
    # 审计：uid / 时间(created_at) / 客户端IP / 浏览器指纹 / 验证方式 / trace_id(=request_id)
    _log(db, u.id, "password_change", json.dumps({
        "method": "old_password",
        "fingerprint": fingerprint,
        "keep_current_device": req.keep_current_device,
        "sessions_revoked": revoked_scope,
    }, ensure_ascii=False), client_ip)
    await db.commit()
    if revoked_scope == "all":
        # 全部下线（含本机）：清除本机登录 Cookie，前端随后跳转登录页
        response.delete_cookie(SESSION_COOKIE, path="/")
        return {"ok": True, "current_session_revoked": True}
    return {"ok": True, "current_session_revoked": False}
