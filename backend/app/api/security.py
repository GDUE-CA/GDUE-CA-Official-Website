"""安全接口：IP 黑白名单 CRUD、封禁状态查询、网络配置读写。

- GET /api/security/ip-rules：列出黑白名单（需 security view）
- POST /api/security/ip-rules：创建规则（需 security manage，仅 super_admin）
- DELETE /api/security/ip-rules/{id}：删除规则（需 security manage）
- GET /api/security/ban-status：公开，返回当前 IP 封禁状态
- GET /api/security/network：读取网络配置（需 security view）
- PUT /api/security/network：修改网络配置（需 security manage）
"""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import ctx_uid, log_action
from app.core.brute_force import (
    BREAK_GLASS_POLICY,
    NORMAL_POLICY,
    list_bans as bf_list_bans,
    unban as bf_unban,
    reset_stage as bf_reset_stage,
)
from app.core.middleware import get_client_ip
from app.core.permissions import require_permission
from app.db.models import (
    AuditLog,
    IpRule,
    IpRuleType,
    LoginSession,
    NetworkConfigHistory,
    SystemSetting,
    User,
)
from app.db.session import get_db
from app.schemas.security import (
    AdminSessionOut,
    BanOut,
    BanResetRequest,
    BanStatusOut,
    IpRuleCreate,
    IpRuleOut,
    NetworkConfigOut,
    NetworkConfigUpdate,
)
from app.utils.crud import apply_eq, apply_search, paginate

router = APIRouter(prefix="/api/security", tags=["security"])


def _log(db: AsyncSession, ctx_or_uid, action: str, detail: str | None, ip: str | None):
    """统一审计写入：ctx_or_uid 支持 ctx dict（自动区分 Break-Glass）/ int / None。"""
    log_action(db, ctx_or_uid, action, detail=detail, ip=ip)


def _is_expired(expires_at) -> bool:
    """判断规则是否已过期（UTC naive 存储）"""
    if not expires_at:
        return False
    exp = expires_at.replace(tzinfo=timezone.utc) if expires_at.tzinfo is None else expires_at
    return datetime.now(timezone.utc) >= exp


# ---------- IP 规则列表 ----------
@router.get("/ip-rules", response_model=list[IpRuleOut])
async def list_ip_rules(
    type: str | None = None,
    q: str | None = None,
    user: dict = Depends(require_permission("security", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """列出 IP 规则；支持按 type=whitelist/blacklist 过滤、按 rule/label/reason 搜索。"""
    stmt = select(IpRule).order_by(IpRule.created_at.desc())
    if type:
        try:
            t = IpRuleType(type)
        except ValueError as e:
            raise HTTPException(status_code=400, detail="type 必须为 whitelist 或 blacklist") from e
        stmt = apply_eq(stmt, IpRule.type, t)
    if q:
        stmt = apply_search(stmt, [IpRule.rule, IpRule.label, IpRule.reason], q)
    rows = (await db.execute(stmt)).scalars().all()
    return rows


# ---------- 创建规则 ----------
@router.post("/ip-rules", response_model=IpRuleOut, status_code=201)
async def create_ip_rule(
    payload: IpRuleCreate,
    request: Request,
    user: dict = Depends(require_permission("security", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    try:
        rule_type = IpRuleType(payload.type)
    except ValueError as e:
        raise HTTPException(status_code=400, detail="type 必须为 whitelist 或 blacklist") from e

    # bound_user_id 存在性校验
    if payload.bound_user_id is not None:
        from app.db.models import User
        exists = await db.get(User, payload.bound_user_id)
        if not exists:
            raise HTTPException(status_code=400, detail="bound_user_id 指向的账号不存在")

    rec = IpRule(
        type=rule_type,
        rule=payload.rule,
        label=payload.label,
        reason=payload.reason,
        expires_at=payload.expires_at.replace(tzinfo=None) if payload.expires_at else None,
        bound_user_id=payload.bound_user_id,
        created_by=ctx_uid(user),
    )
    db.add(rec)
    _log(db, user, f"ip_rule.{rule_type.value}.create",
         f"{rec.rule} | reason={rec.reason or ''} | bound={rec.bound_user_id}",
         get_client_ip(request))
    await db.commit()
    await db.refresh(rec)
    return rec


# ---------- 删除规则 ----------
@router.delete("/ip-rules/{rule_id}", status_code=204)
async def delete_ip_rule(
    rule_id: int,
    request: Request,
    user: dict = Depends(require_permission("security", "delete")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    rec = await db.get(IpRule, rule_id)
    if not rec:
        raise HTTPException(status_code=404, detail="规则不存在")
    _log(db, user, f"ip_rule.{rec.type.value}.delete",
         f"{rec.rule} | id={rule_id}", get_client_ip(request))
    await db.delete(rec)
    await db.commit()


# ---------- 封禁状态（公开） ----------
@router.get("/ban-status", response_model=BanStatusOut)
async def get_ban_status(request: Request):
    """返回当前请求 IP 的封禁状态；未封禁返回 {banned: false}。"""
    from app.core.middleware import _ip_rules_cache, _ip_hit_rule
    # 复用中间件内存缓存（已由 ip_rules_middleware 定期刷新）
    # 缓存可能未刷新（如启动后第一次请求）；此处直接读 DB 保证准确
    from app.db.session import async_session
    ip = get_client_ip(request)
    if not ip:
        return BanStatusOut(banned=False)
    async with async_session() as s:
        rows = (await s.execute(
            select(IpRule).where(IpRule.type == IpRuleType.BLACKLIST)
        )).scalars().all()
        now = datetime.now(timezone.utc)
        for r in rows:
            if r.expires_at:
                exp = r.expires_at.replace(tzinfo=timezone.utc) if r.expires_at.tzinfo is None else r.expires_at
                if now >= exp:
                    continue
            if _ip_hit_rule(ip, r.rule):
                exp_out = None
                permanent = True
                if r.expires_at:
                    exp = r.expires_at.replace(tzinfo=timezone.utc) if r.expires_at.tzinfo is None else r.expires_at
                    exp_out = exp
                    permanent = False
                return BanStatusOut(
                    banned=True,
                    reason=r.reason,
                    expires_at=exp_out,
                    permanent=permanent,
                )
    return BanStatusOut(banned=False)


# ---------- 网络配置 ----------
async def _get_or_create_settings(db: AsyncSession) -> SystemSetting:
    rec = await db.get(SystemSetting, 1)
    if not rec:
        rec = SystemSetting(id=1)
        db.add(rec)
        await db.flush()
    return rec


def _log_network_change(db: AsyncSession, rec: SystemSetting, uid: int | None,
                        changed_keys: list[str], ip: str | None):
    snapshot = {
        "network_port": rec.network_port,
        "network_listen_ip": rec.network_listen_ip,
        "network_domains": rec.network_domains,
    }
    summary = f"修改网络配置：{', '.join(changed_keys)}" if changed_keys else None
    db.add(NetworkConfigHistory(
        config_snapshot=snapshot,
        change_summary=summary,
        user_id=uid,
        ip=ip,
        created_at=datetime.now(timezone.utc),
    ))


async def _trim_history(db: AsyncSession):
    rows = await db.execute(
        select(NetworkConfigHistory).order_by(NetworkConfigHistory.created_at.desc())
    )
    for old in rows.scalars().all()[5:]:
        await db.delete(old)


@router.get("/network", response_model=NetworkConfigOut)
async def get_network_config(
    user: dict = Depends(require_permission("security", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    rec = await _get_or_create_settings(db)
    return rec


@router.put("/network", response_model=NetworkConfigOut)
async def update_network_config(
    payload: NetworkConfigUpdate,
    request: Request,
    user: dict = Depends(require_permission("security", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    rec = await _get_or_create_settings(db)
    network_keys = {"network_port", "network_listen_ip", "network_domains"}
    changed_keys = [k for k in payload.model_dump(exclude_unset=True).keys() if k in network_keys]
    for k, v in payload.model_dump(exclude_unset=True).items():
        if v is not None:
            setattr(rec, k, v)
    uid = ctx_uid(user)
    client_ip = get_client_ip(request)
    _log(db, user, "security.network.update",
         f"changed: {changed_keys}" if changed_keys else "no-op", client_ip)
    if changed_keys:
        _log_network_change(db, rec, uid, changed_keys, client_ip)
        await _trim_history(db)
    await db.commit()
    await db.refresh(rec)
    return rec


# ---------- 登录防爆破封禁面板（后台） ----------
admin_router = APIRouter(prefix="/api/admin/security", tags=["security-admin"])

_BAN_POLICIES = {"break_glass": BREAK_GLASS_POLICY, "normal": NORMAL_POLICY}






@admin_router.get("/bans", response_model=list[BanOut])
async def list_bans(
    user: dict = Depends(require_permission("security", "manage")),
):
    """枚举全部封禁条目（Break-Glass + 普通账号两套策略合并）。"""
    out: list[BanOut] = []
    for p in (BREAK_GLASS_POLICY, NORMAL_POLICY):
        for e in await bf_list_bans(p):
            out.append(BanOut(
                policy=e.policy, account=e.account, account_label=e.account_label,
                dim=e.dim, dim_value=e.dim_value, stage=e.stage,
                banned_at=e.banned_at, until=e.until, permanent=e.permanent,
                last_fail_at=e.last_fail_at, ip=e.ip,
            ))
    return out


@admin_router.delete("/bans")
async def unban(
    policy: str,
    account: str,
    dim: str,
    dim_value: str,
    request: Request,
    user: dict = Depends(require_permission("security", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """手动解除封禁（含永久封禁）。"""
    p = _BAN_POLICIES.get(policy)
    if not p:
        raise HTTPException(status_code=400, detail="未知的封禁策略")
    removed = await bf_unban(p, account, dim, dim_value)
    _log(db, user, "security.ban.unban",
         f"policy:{policy} account:{account} dim:{dim} removed:{removed}",
         get_client_ip(request))
    await db.commit()
    return {"ok": True, "removed": removed}


@admin_router.post("/bans/reset")
async def reset_ban_stage(
    req: BanResetRequest,
    request: Request,
    user: dict = Depends(require_permission("security", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """重置指定账号+维度的错误计数与惩罚阶段（不解除已生效封禁）。"""
    p = _BAN_POLICIES.get(req.policy)
    if not p:
        raise HTTPException(status_code=400, detail="未知的封禁策略")
    reset = await bf_reset_stage(p, req.account, req.dim, req.dim_value)
    _log(db, user, "security.ban.reset_stage",
         f"policy:{req.policy} account:{req.account} dim:{req.dim} reset:{reset}",
         get_client_ip(request))
    await db.commit()
    return {"ok": True, "reset": reset}


# ---------- 在线会话（管理端）：查看全站在线设备 + 强制下线 ----------
def _naive_utc_now() -> datetime:
    """数据库会话时间列统一存 naive UTC（同 app.db.models.UTCDateTime 约定）。"""
    return datetime.now(timezone.utc).replace(tzinfo=None)


@admin_router.get("/sessions")
async def list_active_sessions(
    q: str | None = Query(default=None, description="账号 / 邮箱 / IP / 设备关键字"),
    active_only: bool = Query(default=True, description="仅显示未撤销且未过期的会话"),
    idle_minutes: int | None = Query(
        default=None, ge=1, le=10080,
        description="只显示最近 N 分钟内有活动的会话（滑动续期写入 last_active_at）",
    ),
    page: int = 1,
    page_size: int = 20,
    user: dict = Depends(require_permission("security", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """分页列出全站登录会话（默认只看仍然有效的）。

    会话表是登录时落库的真实记录（login_sessions），踢出即写 revoked，
    token 校验会立即失效，所以这里不需要维护第二份在线状态。
    """
    stmt = select(LoginSession).join(User, User.id == LoginSession.user_id)
    now = _naive_utc_now()
    if active_only:
        stmt = stmt.where(
            LoginSession.revoked.is_(False),
            LoginSession.expires_at > now,
        )
    if idle_minutes:
        stmt = stmt.where(LoginSession.last_active_at >= now - timedelta(minutes=idle_minutes))
    if q:
        kw = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                User.username.ilike(kw),
                User.real_name.ilike(kw),
                User.email.ilike(kw),
                LoginSession.ip.ilike(kw),
                LoginSession.device_name.ilike(kw),
            )
        )
    stmt = stmt.order_by(LoginSession.last_active_at.desc(), LoginSession.id.desc())

    rows_page = await paginate(db, stmt, page, page_size)
    rows = rows_page["items"]
    uids = {r.user_id for r in rows}
    profiles: dict[int, User] = {}
    if uids:
        for u in (await db.execute(select(User).where(User.id.in_(uids)))).scalars().all():
            profiles[u.id] = u

    jti = user.get("jti")
    items = []
    for r in rows:
        p = profiles.get(r.user_id)
        items.append(AdminSessionOut(
            id=r.id,
            user_id=r.user_id,
            username=p.username if p else f"#{r.user_id}",
            real_name=p.real_name if p else None,
            email=p.email if p else None,
            device_name=r.device_name,
            device_model=r.device_model,
            ip=r.ip,
            location_zh=r.location_zh,
            location_en=r.location_en,
            remember_device=r.remember_device,
            revoked=r.revoked,
            login_at=r.login_at,
            last_active_at=r.last_active_at,
            expires_at=r.expires_at,
            is_current=bool(jti) and r.session_id == jti,
        ))
    return {
        "items": items,
        "total": rows_page["total"],
        "page": rows_page["page"],
        "page_size": rows_page["page_size"],
    }


@admin_router.delete("/sessions/{session_row_id}")
async def revoke_active_session(
    session_row_id: int,
    request: Request,
    user: dict = Depends(require_permission("security", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """强制下线一条会话（等价于该设备立即失效，需重新登录）。

    manage 仅 super_admin：踢人属于高影响动作，普通 admin 只能看。
    """
    sess = (await db.execute(
        select(LoginSession).join(User, User.id == LoginSession.user_id)
        .where(LoginSession.id == session_row_id)
    )).scalar_one_or_none()
    if not sess:
        raise HTTPException(status_code=404, detail="会话不存在")
    if sess.revoked:
        raise HTTPException(status_code=400, detail="该会话已退出")
    sess.revoked = True
    sess.revoked_at = _naive_utc_now()
    _log(db, user, "session.admin_revoke",
         f"session:{sess.session_id[:8]} user:{sess.user_id} device:{sess.device_model}",
         get_client_ip(request))
    await db.commit()
    return {"ok": True, "current_kicked": bool(user.get("jti")) and sess.session_id == user.get("jti")}
