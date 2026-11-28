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

from app.api.auth import (
    _log,
    _now,
    _reject_break_glass,
    _require_strong_password,
    _revoke_user_sessions,
    _sniff_image,
    parse_user_agent,
)

from app.services.email_alias import email_hash as _email_hash, is_placeholder_email as _placeholder_email

from app.services.security_questions import security_answer_digest, validate_preset_questions

router = APIRouter(prefix="/api/auth", tags=["auth-admin"])
settings = get_settings()
logger = logging.getLogger("gdueca.auth.admin")

# ---------- 用户管理（查看：users:view；管理：仅 super_admin） ----------
@router.get("/users", response_model=list[UserOut] | dict)
async def list_users(
    q: str | None = None,
    role: UserRole | None = None,
    is_active: bool | None = None,
    include_deleted: bool = False,
    page: int | None = Query(default=None, ge=1, description="传入时分页返回 {items,total,page,page_size}；缺省返回全量列表（兼容）"),
    page_size: int = Query(default=20, ge=1, le=200),
    user: dict = Depends(require_permission("users", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """账号列表：q 模糊匹配显示名称/真实姓名/学号/邮箱，支持角色与启用状态筛选。

    默认排除软删除账号（内容回收站数据走 /api/admin/recycle）。
    传 page 参数时启用分页（P0 规范：用户分页列表）。
    """
    stmt = select(User).order_by(User.id)
    if not include_deleted:
        stmt = stmt.where(User.is_deleted.is_(False))
    if q:
        kw = f"%{q}%"
        stmt = stmt.where(or_(
            User.username.like(kw),
            User.real_name.like(kw),
            User.student_id.like(kw),
            User.email.like(kw),
        ))
    if role:
        stmt = stmt.where(User.role == role)
    if is_active is not None:
        stmt = stmt.where(User.is_active == is_active)

    async def _custom_role_names(ids: set[int]) -> dict[int, str]:
        """批量加载自定义角色组名称映射（V0.6.3 需求7 回填 custom_role_name）。"""
        if not ids:
            return {}
        rows = (await db.execute(
            select(CustomRole.id, CustomRole.name).where(CustomRole.id.in_(ids))
        )).all()
        return dict(rows)

    if page is None:
        result = await db.execute(stmt)
        users = result.scalars().all()
        name_map = await _custom_role_names(
            {x.custom_role_id for x in users if x.custom_role_id}
        )
        out_list = []
        for x in users:
            item = UserOut.model_validate(x)
            item.custom_role_name = name_map.get(x.custom_role_id)
            out_list.append(item)
        return out_list
    # 裸 ORM 对象无法被 dict 响应分支序列化，必须经 UserOut 转为 JSON 基本类型
    paged = await paginate(db, stmt, page, page_size, out_model=UserOut)
    items = paged.get("items", [])
    name_map = await _custom_role_names(
        {it["custom_role_id"] for it in items if it.get("custom_role_id")}
    )
    for it in items:
        it["custom_role_name"] = name_map.get(it.get("custom_role_id"))
    return paged


@router.get("/users/{user_id}", response_model=UserOut)
async def get_user_detail(
    user_id: int,
    user: dict = Depends(require_permission("users", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """用户详情（P0：GET /api/admin/users/{id} 语义；回收站中的账号同样可查）。"""
    u = await db.get(User, user_id)
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    return u


@router.post("/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def create_user(
    req: UserCreate,
    request: Request,
    user: dict = Depends(require_role(Role.SUPER_ADMIN)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    # 查重
    existing = await db.execute(
        select(User).where(or_(User.username == req.username, User.email == req.email))
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="用户名或邮箱已存在")
    new_user = User(
        username=req.username,
        email=req.email,
        password_hash=hash_password(req.password),
        role=UserRole(req.role.value),
        # 管理员代设的初始密码，首次登录必须修改
        must_change_password=True,
        student_id=req.student_id,
        real_name=req.real_name,
        phone=req.phone,
        # 超管创建的账号已登记学号/真名/手机号，视为已实名
        realname_verified=True,
    )
    db.add(new_user)
    await db.flush()
    _log(db, user, "user.create", f"user:{new_user.id} role:{req.role.value}",
         get_client_ip(request))
    return new_user


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: int,
    request: Request,
    user: dict = Depends(require_role(Role.SUPER_ADMIN)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """软删除账号：送入内容回收站，定时任务 30 天后物理清除。

    历史报名记录完整保留（统计不受影响）；会话全部吊销、登录被拒绝。
    """
    if ctx_uid(user) == user_id:
        raise HTTPException(status_code=400, detail="不能删除自己")
    u = await db.get(User, user_id)
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    if u.is_deleted:
        raise HTTPException(status_code=400, detail="该账号已在内容回收站中")
    u.is_deleted = True
    u.deleted_at = _now()
    u.is_active = False
    await _revoke_user_sessions(db, user_id)
    _log(db, user, "user.delete", f"user:{user_id} soft", get_client_ip(request))


@router.put("/users/{user_id}", response_model=UserOut)
async def update_user(
    user_id: int,
    req: UserUpdate,
    request: Request,
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """更新账号信息：自己可改基础资料，super_admin 额外可改 role/is_active/permission_overrides。"""
    is_self = ctx_uid(user) == user_id
    is_super = user["role"] == Role.SUPER_ADMIN.value
    if not (is_self or is_super):
        raise HTTPException(status_code=403, detail="只能修改自己的信息")
    if not is_super and (req.role is not None or req.is_active is not None
                         or req.permission_overrides is not None
                         or req.custom_role_id is not None
                         or req.custom_role_ids is not None
                         or req.club_position is not None):
        raise HTTPException(status_code=403, detail="无权修改角色、账号状态、权限或职务")

    u = await db.get(User, user_id)
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")

    # 权限覆盖仅 super_admin 可写；不能改自己的覆盖（防止提权），模块键必须合法
    if req.permission_overrides is not None:
        if is_self:
            raise HTTPException(status_code=400, detail="不能修改自己的权限覆盖")
        unknown = set(req.permission_overrides.keys()) - set(PERMISSION_MODULES)
        if unknown:
            raise HTTPException(status_code=400, detail=f"未知权限模块: {', '.join(sorted(unknown))}")
        for mod, actions in req.permission_overrides.items():
            if not isinstance(actions, list) or any(a not in ("view", "manage") for a in actions):
                raise HTTPException(status_code=400, detail="权限动作仅支持 view / manage")
        u.permission_overrides = req.permission_overrides or None
        # V0.5.5 §3.2：覆盖矩阵变更加专门审计（detail 带模块清单，区别于笼统 user.update）
        _log(db, user, "user.permission_overrides",
             f"user:{user_id} {json.dumps(req.permission_overrides, ensure_ascii=False)}",
             get_client_ip(request))

    # V0.6.1 需求5：用户名永久不可修改，管理端同样拒绝
    if req.username is not None and req.username != u.username:
        raise HTTPException(status_code=400, detail="用户名不可修改")
    if req.real_name is not None:
        u.real_name = req.real_name
    if req.student_id is not None:
        u.student_id = req.student_id
    if req.phone is not None:
        u.phone = req.phone

    # 仅 super_admin 可改角色和停用状态；不能降级 / 停用自己，避免失去最后的超管
    if is_super:
        if is_self and (
            (req.role is not None and req.role != Role.SUPER_ADMIN) or req.is_active is False
        ):
            raise HTTPException(status_code=400, detail="不能降级或停用自己的账号")
        if req.role is not None and req.role.value != u.role.value:
            _log(db, user, "user.role_change",
                 f"user:{user_id} {u.role.value}->{req.role.value}", get_client_ip(request))
            u.role = UserRole(req.role.value)
            await _revoke_user_sessions(db, user_id)
        if req.is_active is not None and req.is_active != u.is_active:
            u.is_active = req.is_active
            if not req.is_active:
                await _revoke_user_sessions(db, user_id)
        # 社团职务（展示层，与权限解耦）：空串 = 清除（置 NULL）
        if req.club_position is not None:
            new_pos = req.club_position or None
            if new_pos != u.club_position:
                _log(db, user, "user.club_position",
                     f"user:{user_id} {u.club_position or '-'}->{new_pos or '-'}",
                     get_client_ip(request))
                u.club_position = new_pos
        # 自定义角色组（V0.6.3 需求7）：0 = 清除关联；>0 = 设置为目标自定义角色组
        # （仅允许关联 builtin_key 为 NULL 的自定义角色组，内置角色行走 role 字段）
        if req.custom_role_id is not None:
            new_cr_id = req.custom_role_id or None
            if new_cr_id is not None:
                cr = await db.get(CustomRole, new_cr_id)
                if cr is None or cr.builtin_key is not None:
                    raise HTTPException(status_code=400, detail="目标角色组不存在或为内置角色")
            if new_cr_id != u.custom_role_id:
                _log(db, user, "user.custom_role",
                     f"user:{user_id} {u.custom_role_id or '-'}->{new_cr_id or '-'}",
                     get_client_ip(request))
                u.custom_role_id = new_cr_id
        # 多用户组（非 None 时整体替换）：三态按 allow > readonly > deny 合并
        if req.custom_role_ids is not None:
            target_ids = sorted(set(req.custom_role_ids))
            if target_ids:
                found = (await db.execute(
                    select(CustomRole.id).where(
                        CustomRole.id.in_(target_ids), CustomRole.builtin_key.is_(None)
                    )
                )).scalars().all()
                if set(found) != set(target_ids):
                    raise HTTPException(status_code=400, detail="目标用户组不存在或为内置角色")
            old_ids = sorted((await db.execute(
                select(UserCustomRole.role_id).where(UserCustomRole.user_id == user_id)
            )).scalars().all())
            if old_ids != target_ids:
                await db.execute(
                    sa_delete(UserCustomRole).where(UserCustomRole.user_id == user_id)
                )
                for role_id in target_ids:
                    db.add(UserCustomRole(user_id=user_id, role_id=role_id))
                _log(db, user, "user.custom_role_groups",
                     f"user:{user_id} {old_ids}->{target_ids}", get_client_ip(request))

    _log(db, user, "user.update", f"user:{user_id}", get_client_ip(request))
    await db.commit()
    await db.refresh(u)
    return u




@router.post("/users/batch")
async def batch_update_users(
    body: UsersBatchUpdate,
    request: Request,
    user: dict = Depends(require_role(Role.SUPER_ADMIN)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """批量启停账号：仅 super_admin；不能包含自己；停用即撤销其会话并审计。"""
    me = ctx_uid(user)
    if me is not None and me in body.ids:
        raise HTTPException(status_code=400, detail="不能批量操作自己的账号")
    updated: list[int] = []
    not_found: list[int] = []
    for uid in body.ids:
        u = await db.get(User, uid)
        if not u:
            not_found.append(uid)
            continue
        if u.is_active != body.is_active:
            u.is_active = body.is_active
            if not body.is_active:
                await _revoke_user_sessions(db, uid)
        updated.append(uid)
    _log(db, user, "user.batch_update",
         f"is_active={body.is_active} updated={updated} not_found={not_found}",
         get_client_ip(request))
    await db.commit()
    return {"updated": len(updated), "not_found": not_found}


async def require_break_glass(user: dict = Depends(require_role(Role.SUPER_ADMIN))) -> dict:
    """依赖：仅 Break-Glass 应急账号可用（普通 super_admin 明确不可用）。"""
    if not user.get("break_glass"):
        raise HTTPException(status_code=403, detail="仅应急账号可执行该操作")
    return user


@router.post("/users/purge-admins")
async def purge_admin_accounts(
    request: Request,
    user: dict = Depends(require_break_glass),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """灾难修复特权（仅 Break-Glass）：清空数据库内全部 admin / super_admin 业务账号。

    软删除送入内容回收站（可由应急账号恢复）；不受普通管理员「至少保留一个
    admin」的保护限制。member / editor 账号不受影响。逐批写入审计日志。
    """
    client_ip = get_client_ip(request)
    rows = (await db.execute(
        select(User).where(
            User.role.in_([UserRole.ADMIN, UserRole.SUPER_ADMIN]),
            User.is_deleted.is_(False),
        )
    )).scalars().all()
    purged: list[int] = []
    for u in rows:
        u.is_deleted = True
        u.deleted_at = _now()
        u.is_active = False
        await _revoke_user_sessions(db, u.id)
        purged.append(u.id)
    _log(db, user, "user.purge_admins", f"count:{len(purged)} ids:{purged}", client_ip)
    await db.commit()
    return {"ok": True, "purged": len(purged)}


def _generate_temp_password(username: str, email: str) -> str:
    """生成满足强口令策略的一次性临时密码。"""
    while True:
        candidate = secrets.token_urlsafe(12) + secrets.choice("!@#$%^&*") + "Aa9"
        if not check_password_strength(candidate, username, email):
            return candidate


@router.post("/users/{user_id}/reset-password")
async def admin_reset_user_password(
    user_id: int,
    request: Request,
    user: dict = Depends(require_role(Role.SUPER_ADMIN)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """超级管理员重置任意账号密码：生成临时密码一次性返回，账号强制下次登录改密。"""
    u = await db.get(User, user_id)
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    temp_password = _generate_temp_password(u.username, u.email)
    u.password_hash = hash_password(temp_password)
    u.must_change_password = True
    u.password_changed_at = _now()
    # 重置后全部会话下线，须用临时密码重新登录
    await _revoke_user_sessions(db, user_id)
    _log(db, user, "user.reset_password", f"user:{user_id}",
         get_client_ip(request))
    await db.commit()
    return {"temp_password": temp_password}


# ---------- 忘记密码申请（公开） ----------
@router.post(
    "/forgot-password",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit("forgot-password", limit=5, window_seconds=3600))],
)
async def submit_forgot_password(
    req: ForgotPasswordRequest,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """访客提交忘记密码申请，管理员审核后手动联系处理。"""
    reset_req = PasswordResetRequest(
        contact_email=req.contact_email,
        username_hint=req.username_hint,
        reason=req.reason,
    )
    db.add(reset_req)
    await db.flush()
    _log(db, None, "password_reset.submit", f"reset:{reset_req.id}", get_client_ip(request))
    await db.commit()
    return {"ok": True, "id": reset_req.id}


# ---------- 忘记密码：邮箱验证码（公开，独立于人工审核流） ----------




@router.post(
    "/forgot-password/send-code",
    dependencies=[Depends(rate_limit("forgot-send-code", limit=5, window_seconds=3600))],
)
async def send_forgot_password_code(
    req: ForgotPasswordSendCodeRequest,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """发送忘记密码验证码到绑定邮箱（未登录找回密码专用通道）。

    防账号枚举（需求硬性规定）：邮箱不存在 / 未绑定 / 占位邮箱 / 停用账号 /
    发送失败，对外一律返回统一模糊提示；真实情况仅写审计与服务端日志。
    限流：IP 5次/小时（rate_limit）+ 同邮箱重发间隔（KV TTL）。
    BG 应急账号无邮箱绑定，天然不适用（其密码遗忘仅可通过环境变量重置）。
    """
    client_ip = get_client_ip(request)
    email = str(req.email).strip()
    ehash = _email_hash(email)
    kv = get_kv()
    sent_key = f"pwreset:sent:{ehash}"
    code_key = f"pwreset:code:{ehash}"
    att_key = f"pwreset:att:{ehash}"

    # 重发间隔：对任何邮箱统一执行（间隔提示本身不暴露邮箱是否存在）
    if await kv.exists(sent_key):
        return {"ok": True, "message": "验证码发送间隔未到，请稍后查收"}
    await kv.set(sent_key, "1", ttl_seconds=settings.EMAIL_CODE_RESEND_INTERVAL_SECONDS)

    user = None
    if not _placeholder_email(email):
        user = (await db.execute(
            select(User).where(User.email == email, User.is_deleted.is_(False))
        )).scalar_one_or_none()
        if user is not None and not user.is_active:
            user = None

    code_sent = False
    if user is not None:
        code = f"{secrets.randbelow(1000000):06d}"
        await kv.setex(code_key, settings.EMAIL_CODE_TTL_SECONDS,
                       hashlib.sha256(code.encode()).hexdigest())
        await kv.setex(att_key, settings.EMAIL_CODE_TTL_SECONDS, "0")
        subject = "GDUE-CA 密码重置验证码"
        body = (
            "您正在重置 GDUE-CA 账号的登录密码。\n\n"
            f"验证码：{code}\n"
            f"{max(settings.EMAIL_CODE_TTL_SECONDS // 60, 1)} 分钟内有效，"
            "请勿泄露给他人。若非本人操作，请忽略本邮件。\n"
        )
        code_sent = await send_email(email, subject, body)
        if not code_sent:
            # SMTP 未配置或发送失败：开发兜底仅记录服务端日志（绝不通过响应回传验证码）
            logger.warning(
                "忘记密码验证码未成功投递（SMTP未配置或失败，仅限开发环境排查）邮箱=%s 验证码=%s",
                email, code)

    _log(db, None, "password_reset.code_sent",
         f"email_hash:{ehash[:12]} sent:{code_sent} smtp:{mailer_configured()}", client_ip)
    await db.commit()
    return {"ok": True, "message": "若该邮箱已绑定账号，验证码已发送，请查收"}


@router.post(
    "/forgot-password/reset",
    dependencies=[Depends(rate_limit("forgot-reset", limit=10, window_seconds=3600))],
)
async def reset_password_with_code(
    req: ForgotPasswordResetRequest,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """邮箱验证码重置密码：校验验证码 + 强密码策略 + 二次确认（schema 层）。

    成功后该账号全部会话强制下线（无保留本机选项），跳转登录页重新登录。
    验证码错误 / 过期 / 尝试次数用尽，对外统一模糊提示（防猜测防枚举）。
    """
    client_ip = get_client_ip(request)
    fingerprint = (request.headers.get("x-browser-fingerprint") or "").strip()[:128] or None
    email = str(req.email).strip()
    ehash = _email_hash(email)
    kv = get_kv()
    code_key = f"pwreset:code:{ehash}"
    att_key = f"pwreset:att:{ehash}"

    raw = await kv.get(code_key)
    if not raw:
        raise HTTPException(status_code=400, detail="验证码无效或已过期")
    # 每次校验尝试即计数（incrby 保留原 TTL）；超过上限立即作废
    attempts = await kv.incrby(att_key, 1)
    if attempts > settings.EMAIL_CODE_MAX_ATTEMPTS:
        await kv.delete(code_key, att_key)
        raise HTTPException(status_code=400, detail="验证码无效或已过期")
    if raw != hashlib.sha256(req.code.encode()).hexdigest():
        raise HTTPException(status_code=400, detail="验证码无效或已过期")

    user = (await db.execute(
        select(User).where(User.email == email, User.is_deleted.is_(False))
    )).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=400, detail="验证码无效或已过期")

    _require_strong_password(req.new_password, user.username, user.email)
    user.password_hash = hash_password(req.new_password)
    user.must_change_password = False
    user.password_changed_at = _now()
    # 全部会话强制下线（无保留本机选项）
    await _revoke_user_sessions(db, user.id)
    await kv.delete(code_key, att_key, f"pwreset:sent:{ehash}")
    _log(db, user.id, "password_reset", json.dumps({
        "method": "email_verification_code",
        "fingerprint": fingerprint,
        "sessions_revoked": "all",
    }, ensure_ascii=False), client_ip)
    await db.commit()
    return {"ok": True}


# ---------- 忘记密码申请列表（仅 admin+） ----------
@router.get("/password-resets", response_model=list[PasswordResetOut])
async def list_password_resets(
    status_filter: PasswordResetStatus | None = None,
    user: dict = Depends(require_permission("review.resets", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    stmt = select(PasswordResetRequest)
    if status_filter:
        # str 枚举成员与 String 列比较时按其值绑定（"pending" 等）
        stmt = stmt.where(PasswordResetRequest.status == status_filter)
    stmt = stmt.order_by(PasswordResetRequest.created_at.desc())
    result = await db.execute(stmt)
    return result.scalars().all()


# ---------- 处理忘记密码申请（仅 admin+） ----------
@router.patch("/password-resets/{reset_id}", response_model=PasswordResetOut)
async def handle_password_reset(
    reset_id: int,
    req: PasswordResetHandleRequest,
    request: Request,
    user: dict = Depends(require_permission("review.resets", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    reset_req = await db.get(PasswordResetRequest, reset_id)
    if not reset_req:
        raise HTTPException(status_code=404, detail="申请不存在")
    reset_req.status = req.status
    reset_req.admin_note = req.admin_note
    reset_req.handled_by = ctx_uid(user)
    reset_req.handled_at = _now()
    _log(db, user, f"password_reset.{req.status}", f"reset:{reset_id}",
         get_client_ip(request))
    await db.commit()
    return reset_req




# ---------- 批量处理忘记密码申请（仅 admin+） ----------
@router.post("/password-resets/batch")
async def batch_handle_password_resets(
    req: PasswordResetBatchRequest,
    request: Request,
    user: dict = Depends(require_permission("review.resets", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    if not req.ids:
        raise HTTPException(status_code=400, detail="未选择任何申请")
    result = await db.execute(
        select(PasswordResetRequest).where(PasswordResetRequest.id.in_(req.ids))
    )
    rows = result.scalars().all()
    for row in rows:
        row.status = req.status
        row.handled_by = ctx_uid(user)
        row.handled_at = _now()
    _log(db, user, f"password_reset.batch_{req.status.value}",
         ",".join(str(i) for i in req.ids), get_client_ip(request))
    await db.commit()
    return {"updated": len(rows)}


# ---------- 安全问题（per-user 3 个，答对 2/3 可恢复账号） ----------




# 防账号枚举：账号不存在 / 未设安全问题时返回的固定假预设问题（3 个）
_FAKE_SECURITY_QUESTIONS = [
    SecurityQuestionOutItem(position=1, question="sq.first_pet", is_custom=False),
    SecurityQuestionOutItem(position=2, question="sq.birth_city", is_custom=False),
    SecurityQuestionOutItem(position=3, question="sq.first_school", is_custom=False),
]


@router.get("/security-questions/presets")
async def list_preset_security_questions(
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """返回启用中的预设问题列表（公开，前端下拉用）。

    V0.5.8 题库 DB 化：按 X-Locale 返回对应语言文本（zh 系→question_zh，其余→question_en）；
    响应结构为对象数组 ``[{key, question}]``，key 仅历史内置题有值（新选题为 None）。
    """
    from app.core.localization import X_LOCALE_HEADER
    from app.db.models import SecurityPresetQuestion
    raw = request.headers.get(X_LOCALE_HEADER, "")
    is_zh = raw.lower().startswith("zh")
    rows = (await db.execute(
        select(SecurityPresetQuestion)
        .where(SecurityPresetQuestion.enabled.is_(True))
        .order_by(SecurityPresetQuestion.sort_order.asc(), SecurityPresetQuestion.id.asc())
    )).scalars().all()
    return ok({"presets": [
        {"key": q.key, "question": q.question_zh if is_zh else q.question_en}
        for q in rows
    ]})


@router.get(
    "/security-questions",
    dependencies=[Depends(rate_limit("security_questions", limit=10, window_seconds=60))],
)
async def get_security_questions(
    username: str = Query(..., max_length=128),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """返回指定用户 3 个安全问题（不含答案）。

    定位支持用户名或绑定邮箱（忘记密码分支2 只记得邮箱）；
    防账号枚举：账号不存在 / 已软删 / 未设安全问题时，均返回 3 个固定假预设问题，
    与真实用户响应结构完全一致，不暴露账号是否存在。
    """
    user = (await db.execute(
        select(User).where(
            or_(User.username == username, User.email == username)
        )
    )).scalar_one_or_none()
    if not user or user.is_deleted:
        return ok({"questions": [q.model_dump() for q in _FAKE_SECURITY_QUESTIONS]})
    rows = (await db.execute(
        select(UserSecurityQuestion)
        .where(UserSecurityQuestion.user_id == user.id)
        .order_by(UserSecurityQuestion.position)
    )).scalars().all()
    if len(rows) < 3:
        # 账号存在但未设 3 个问题（存量未补设）：同样返回假问题
        return ok({"questions": [q.model_dump() for q in _FAKE_SECURITY_QUESTIONS]})
    return ok({"questions": [
        {"position": r.position, "question": r.question, "is_custom": r.is_custom}
        for r in rows
    ]})


@router.post(
    "/recover",
    dependencies=[Depends(rate_limit("recover", limit=5, window_seconds=900))],
)
async def recover_via_security_questions(
    req: RecoverRequest,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """安全问题恢复账号：答对 3 个中 2 个即重置密码 + 撤会话 + must_change_password=True。

    防信息泄露：答错 < 2 时返回与账号不存在相同的模糊 403（不暴露答对几个 / 账号是否存在）。
    所有失败 / 账号不存在均写审计，对外文案统一。
    """
    from app.core.security_questions import RECOVER_MIN_CORRECT
    client_ip = get_client_ip(request)
    # 系统初始化门禁：未完成初始化时该接口无意义（尚无业务账号可恢复）
    ss = await db.get(SystemSetting, 1)
    if ss and not ss.system_initialized:
        return fail(BizCode.SYSTEM_NOT_INITIALIZED, params=_INIT_REQUIRED)
    # 定位账号（username 或 email）
    stmt = select(User)
    if req.username:
        stmt = stmt.where(User.username == req.username)
    else:
        stmt = stmt.where(User.email == str(req.email))
    user = (await db.execute(stmt)).scalar_one_or_none()
    account_hint = (req.username or str(req.email))[:64]
    if not user or user.is_deleted:
        _log(db, None, "account.recover_fail", f"account:{account_hint}", client_ip)
        await db.commit()
        raise HTTPException(status_code=403, detail="安全问题答案错误或不足")
    # 取该用户的 3 个安全问题
    rows = (await db.execute(
        select(UserSecurityQuestion)
        .where(UserSecurityQuestion.user_id == user.id)
        .order_by(UserSecurityQuestion.position)
    )).scalars().all()
    if len(rows) < 3:
        _log(db, user.id, "account.recover_fail", "no_questions", client_ip)
        await db.commit()
        raise HTTPException(status_code=403, detail="安全问题答案错误或不足")
    # 比对答案：逐个 position 匹配，verify_password(digest(input), stored_hash)
    correct = 0
    for ans in req.answers:
        row = next((r for r in rows if r.position == ans.position), None)
        if row and verify_password(security_answer_digest(ans.answer), row.answer_hash):
            correct += 1
    if correct < RECOVER_MIN_CORRECT:
        _log(db, user.id, "account.recover_fail", f"correct:{correct}/{len(rows)}", client_ip)
        await db.commit()
        raise HTTPException(status_code=403, detail="安全问题答案错误或不足")
    # 答对 ≥ 2/3：重置密码 + 撤会话 + must_change_password
    _require_strong_password(req.new_password, user.username, user.email)
    user.password_hash = hash_password(req.new_password)
    user.is_active = True
    user.must_change_password = True
    user.password_changed_at = _now()
    await _revoke_user_sessions(db, user.id)
    _log(db, user.id, "account.recover", f"correct:{correct}/{len(rows)}", client_ip)
    await db.commit()
    return {"ok": True, "username": user.username}


@router.post("/security-questions")
async def setup_security_questions(
    req: SecurityQuestionsSetupRequest,
    request: Request,
    user: dict = Depends(require_role(Role.MEMBER)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """设置 / 补设自己的 3 个安全问题（登录态，需当前密码确认）。

    存量用户登录被拦截补设、主动修改共用此接口；写完清零 must_set_security_questions。
    """
    client_ip = get_client_ip(request)
    u = await db.get(User, int(user["user_id"]))
    if not u:
        raise HTTPException(status_code=404, detail="用户不存在")
    # 当前密码确认（防会话劫持后篡改安全问题）
    if not verify_password(req.current_password, u.password_hash):
        _log(db, u.id, "security_questions.setup_fail", "bad_password", client_ip)
        await db.commit()
        raise HTTPException(status_code=400, detail="当前密码错误")
    # 预设问题合法性校验（题库 DB 化：历史 key 或启用题库文本）
    await validate_preset_questions(db, req.questions)
    # 删除旧问题（如有），写新 3 行
    await db.execute(
        sa_delete(UserSecurityQuestion).where(UserSecurityQuestion.user_id == u.id)
    )
    for item in req.questions:
        db.add(UserSecurityQuestion(
            user_id=u.id,
            question=item.question,
            answer_hash=hash_password(security_answer_digest(item.answer)),
            position=item.position,
            is_custom=item.is_custom,
        ))
    u.must_set_security_questions = False
    _log(db, u.id, "security_questions.setup", f"count:{len(req.questions)}", client_ip)
    await db.commit()
    return {"ok": True}


@router.put("/security-questions")
async def update_security_questions(
    req: SecurityQuestionsSetupRequest,
    request: Request,
    user: dict = Depends(require_role(Role.MEMBER)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """修改自己的 3 个安全问题（需当前密码确认，等价 setup，走 PUT 语义）。"""
    return await setup_security_questions(req, request, user, db)
