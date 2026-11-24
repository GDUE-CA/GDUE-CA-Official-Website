"""登录会话自服务路由（从 auth.py 拆出）。

只负责「当前用户设备列表 / 踢出设备 / 全端登出」的 HTTP 适配，
公共审计与时间工具复用 auth.py，避免规则出现第二份实现。
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import _log, _now, _reject_break_glass
from app.core.csrf import SESSION_COOKIE
from app.core.middleware import get_client_ip
from app.core.security import Role, require_role
from app.db.models import LoginSession
from app.db.session import get_db
from app.schemas.auth import LoginSessionOut

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.get("/sessions", response_model=list[LoginSessionOut])
async def list_sessions(
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    _reject_break_glass(user)
    result = await db.execute(
        select(LoginSession)
        .where(LoginSession.user_id == int(user["user_id"]))
        .order_by(LoginSession.login_at.desc())
        .limit(20)
    )
    jti = user.get("jti")
    out = []
    for row in result.scalars().all():
        item = LoginSessionOut.model_validate(row)
        item.is_current = bool(jti) and row.session_id == jti
        out.append(item)
    return out


@router.delete("/sessions/{session_row_id}")
async def revoke_session(
    session_row_id: int,
    request: Request,
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    _reject_break_glass(user)
    sess = (await db.execute(
        select(LoginSession).where(
            LoginSession.id == session_row_id,
            LoginSession.user_id == int(user["user_id"]),
        )
    )).scalar_one_or_none()
    if not sess:
        raise HTTPException(status_code=404, detail="登录记录不存在")
    if sess.revoked:
        raise HTTPException(status_code=400, detail="该会话已退出")
    sess.revoked = True
    sess.revoked_at = _now()
    _log(db, user, "session.revoke",
         f"session:{sess.session_id[:8]} device:{sess.device_model}",
         get_client_ip(request))
    await db.commit()
    return {"ok": True, "current_kicked": bool(user.get("jti")) and sess.session_id == user["jti"]}


@router.post("/sessions/revoke-others")
async def revoke_other_sessions(
    request: Request,
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """一键下线全部其他设备。"""
    _reject_break_glass(user)
    jti = user.get("jti")
    stmt = select(LoginSession).where(
        LoginSession.user_id == int(user["user_id"]),
        LoginSession.revoked.is_(False),
    )
    if jti:
        stmt = stmt.where(LoginSession.session_id != jti)
    rows = (await db.execute(stmt)).scalars().all()
    now = _now()
    for row in rows:
        row.revoked = True
        row.revoked_at = now
    _log(db, user, "session.revoke_others", f"count:{len(rows)}", get_client_ip(request))
    await db.commit()
    return {"ok": True, "revoked": len(rows)}


@router.post("/sessions/revoke-all")
async def revoke_all_sessions(
    request: Request,
    response: Response,
    user: dict = Depends(require_role(Role.MEMBER, allow_unverified_realname=True)),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """销毁当前用户全部会话并清除 Cookie（含当前会话）。"""
    _reject_break_glass(user)
    uid = int(user["user_id"])
    rows = (await db.execute(
        select(LoginSession).where(
            LoginSession.user_id == uid,
            LoginSession.revoked.is_(False),
        )
    )).scalars().all()
    now = _now()
    for row in rows:
        row.revoked = True
        row.revoked_at = now
    _log(db, user, "session.revoke_all", f"count:{len(rows)}", get_client_ip(request))
    await db.commit()
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True, "revoked": len(rows)}
