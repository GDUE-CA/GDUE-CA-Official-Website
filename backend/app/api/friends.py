"""友链管理接口（新壳：ok() / BizException）。

公开接口：仅返回 enabled=true 的友链，按分组 + 排序值 + id 输出；
管理接口：完整 CRUD，复用 content 模块权限（与内容块同属站点内容维护）。
"""
from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select

from app.core.bizcode import BizCode
from app.core.exceptions import BizException
from app.core.audit import log_action
from app.core.middleware import get_client_ip
from app.core.permissions import require_permission
from app.core.responses import ok
from app.db.models import FriendLink
from app.db.session import get_db
from app.schemas.friend import FriendLinkCreate, FriendLinkOut, FriendLinkUpdate
from app.utils.crud import apply_search, paginate

public_router = APIRouter(prefix="/api/friends", tags=["friends-public"])
admin_router = APIRouter(prefix="/api/admin/friends", tags=["friends-admin"])


async def _get_or_404(db, link_id: int) -> FriendLink:
    row = await db.get(FriendLink, link_id)
    if not row:
        raise BizException(BizCode.NOT_FOUND, reason="友链不存在")
    return row


async def _ensure_url_unique(db, url: str, exclude_id: int | None = None) -> None:
    stmt = select(FriendLink).where(FriendLink.url == url)
    if exclude_id is not None:
        stmt = stmt.where(FriendLink.id != exclude_id)
    if (await db.execute(stmt)).scalar_one_or_none():
        raise BizException(BizCode.CONFLICT, reason="该站点已在友链中")


def _out(row: FriendLink) -> dict:
    return FriendLinkOut.model_validate(row).model_dump(mode="json")


# ==================== 公开接口 ====================

@public_router.get("")
async def list_public_friends(
    db = Depends(get_db, scope="function"),
):
    """公开友链：只输出启用项；campus 在前、community 在后。"""
    rows = (await db.execute(
        select(FriendLink)
        .where(FriendLink.enabled.is_(True))
        .order_by(FriendLink.category.asc(), FriendLink.sort_order.asc(), FriendLink.id.asc())
    )).scalars().all()
    return ok(data={"total": len(rows), "items": [_out(r) for r in rows]})


# ==================== 管理接口 ====================

@admin_router.get("")
async def admin_list_friends(
    q: str | None = Query(default=None, max_length=64),
    enabled: bool | None = Query(default=None),
    category: str | None = Query(default=None, description="campus/community"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    user: dict = Depends(require_permission("content", "view")),
    db = Depends(get_db, scope="function"),
):
    stmt = select(FriendLink)
    if enabled is not None:
        stmt = stmt.where(FriendLink.enabled.is_(enabled))
    if category:
        if category not in ("campus", "community"):
            raise BizException(BizCode.VALIDATION_FAILED, reason="未知分组")
        stmt = stmt.where(FriendLink.category == category)
    stmt = apply_search(stmt, [FriendLink.name_zh, FriendLink.name_en, FriendLink.url], q)
    stmt = stmt.order_by(FriendLink.category.asc(), FriendLink.sort_order.asc(), FriendLink.id.asc())
    data = await paginate(db, stmt, page, page_size, out_model=FriendLinkOut)
    return ok(data=data)


@admin_router.post("")
async def admin_create_friend(
    req: FriendLinkCreate,
    request: Request,
    user: dict = Depends(require_permission("content", "manage")),
    db = Depends(get_db, scope="function"),
):
    await _ensure_url_unique(db, str(req.url))
    row = FriendLink(
        name_zh=req.name_zh,
        name_en=req.name_en,
        description_zh=req.description_zh,
        description_en=req.description_en,
        url=str(req.url),
        logo_url=str(req.logo_url) if req.logo_url else None,
        category=req.category,
        tag=req.tag,
        accent=req.accent,
        sort_order=req.sort_order,
        enabled=req.enabled,
    )
    db.add(row)
    await db.flush()
    log_action(db, user, "friend.create", target=f"friend:{row.id}", ip=get_client_ip(request))
    await db.commit()
    await db.refresh(row)
    return ok(data=_out(row))


@admin_router.put("/{link_id}")
async def admin_update_friend(
    link_id: int,
    req: FriendLinkUpdate,
    request: Request,
    user: dict = Depends(require_permission("content", "manage")),
    db = Depends(get_db, scope="function"),
):
    row = await _get_or_404(db, link_id)
    data = req.model_dump(exclude_unset=True)
    # 除 logo_url 可显式清空外，其余字段都不接受 null（避免把 NOT NULL 列写成空值）。
    for key, value in data.items():
        if value is None and key != "logo_url":
            raise BizException(BizCode.VALIDATION_FAILED, reason=f"{key} 不能为空")
    if "url" in data and data["url"] and str(data["url"]) != row.url:
        await _ensure_url_unique(db, str(data["url"]), exclude_id=row.id)
        data["url"] = str(data["url"])
    if "logo_url" in data:
        data["logo_url"] = str(data["logo_url"]) if data["logo_url"] else None
    for key in (
        "name_zh", "name_en", "description_zh", "description_en", "url",
        "logo_url", "category", "tag", "accent", "sort_order", "enabled",
    ):
        if key in data:
            setattr(row, key, data[key])
    log_action(db, user, "friend.update", target=f"friend:{row.id}", ip=get_client_ip(request))
    await db.commit()
    await db.refresh(row)
    return ok(data=_out(row))


@admin_router.delete("/{link_id}")
async def admin_delete_friend(
    link_id: int,
    request: Request,
    user: dict = Depends(require_permission("content", "delete")),
    db = Depends(get_db, scope="function"),
):
    row = await _get_or_404(db, link_id)
    await db.delete(row)
    log_action(db, user, "friend.delete", target=f"friend:{link_id}", ip=get_client_ip(request))
    await db.commit()
    return ok(data={"id": link_id})
