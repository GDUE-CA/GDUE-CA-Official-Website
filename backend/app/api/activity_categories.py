"""活动分类标签接口。

公开：只返回 enabled=true 的分类，供活动页筛选与标签展示。
管理：增删改查，复用 activities 模块权限；删除仍有活动引用的分类会被拒绝。
"""
from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select

from app.core.audit import log_action
from app.core.bizcode import BizCode
from app.core.exceptions import BizException
from app.core.middleware import get_client_ip
from app.core.permissions import require_permission
from app.core.responses import ok
from app.db.models import Activity, ActivityCategory
from app.db.session import get_db
from app.schemas.activity_category import (
    ActivityCategoryCreate,
    ActivityCategoryOut,
    ActivityCategoryUpdate,
)

public_router = APIRouter(prefix="/api/activity-categories", tags=["activity-categories"])
admin_router = APIRouter(
    prefix="/api/admin/activity-categories", tags=["activity-categories-admin"]
)


def _out(row: ActivityCategory) -> dict:
    return ActivityCategoryOut.model_validate(row).model_dump(mode="json")


async def _get_or_404(db, category_id: int) -> ActivityCategory:
    row = await db.get(ActivityCategory, category_id)
    if not row:
        raise BizException(BizCode.NOT_FOUND, reason="活动分类不存在")
    return row


async def _ensure_slug_unique(db, slug: str, exclude_id: int | None = None) -> None:
    stmt = select(ActivityCategory).where(ActivityCategory.slug == slug)
    if exclude_id is not None:
        stmt = stmt.where(ActivityCategory.id != exclude_id)
    if (await db.execute(stmt)).scalar_one_or_none():
        raise BizException(BizCode.CONFLICT, reason="该分类标识已存在")


@public_router.get("")
async def list_public_categories(db=Depends(get_db, scope="function")):
    rows = (
        await db.execute(
            select(ActivityCategory)
            .where(ActivityCategory.enabled.is_(True))
            .order_by(ActivityCategory.sort_order.asc(), ActivityCategory.id.asc())
        )
    ).scalars().all()
    return ok(data={"total": len(rows), "items": [_out(r) for r in rows]})


@admin_router.get("")
async def admin_list_categories(
    user: dict = Depends(require_permission("activities", "view")),
    db=Depends(get_db, scope="function"),
):
    rows = (
        await db.execute(
            select(ActivityCategory).order_by(
                ActivityCategory.sort_order.asc(), ActivityCategory.id.asc()
            )
        )
    ).scalars().all()
    return ok(data={"total": len(rows), "items": [_out(r) for r in rows]})


@admin_router.post("")
async def admin_create_category(
    req: ActivityCategoryCreate,
    request: Request,
    user: dict = Depends(require_permission("activities", "manage")),
    db=Depends(get_db, scope="function"),
):
    await _ensure_slug_unique(db, req.slug)
    row = ActivityCategory(**req.model_dump())
    db.add(row)
    await db.flush()
    log_action(
        db, user, "activity_category.create", target=f"activity_category:{row.id}",
        ip=get_client_ip(request),
    )
    await db.commit()
    await db.refresh(row)
    return ok(data=_out(row))


@admin_router.put("/{category_id}")
async def admin_update_category(
    category_id: int,
    req: ActivityCategoryUpdate,
    request: Request,
    user: dict = Depends(require_permission("activities", "manage")),
    db=Depends(get_db, scope="function"),
):
    row = await _get_or_404(db, category_id)
    data = req.model_dump(exclude_unset=True)
    for key, value in data.items():
        if value is None:
            raise BizException(BizCode.VALIDATION_FAILED, reason=f"{key} 不能为空")
    if "slug" in data and data["slug"] != row.slug:
        await _ensure_slug_unique(db, data["slug"], exclude_id=row.id)
        # 分类 slug 被活动引用时改名会切断历史数据的展示，因此只允许空分类改名。
        used = (
            await db.execute(
                select(func.count()).select_from(Activity).where(Activity.category == row.slug)
            )
        ).scalar_one()
        if used:
            raise BizException(BizCode.CONFLICT, reason="已有活动使用该分类，不能修改标识")
    for key, value in data.items():
        setattr(row, key, value)
    log_action(
        db, user, "activity_category.update", target=f"activity_category:{row.id}",
        ip=get_client_ip(request),
    )
    await db.commit()
    await db.refresh(row)
    return ok(data=_out(row))


@admin_router.delete("/{category_id}")
async def admin_delete_category(
    category_id: int,
    request: Request,
    user: dict = Depends(require_permission("activities", "manage")),
    db=Depends(get_db, scope="function"),
):
    row = await _get_or_404(db, category_id)
    used = (
        await db.execute(
            select(func.count()).select_from(Activity).where(Activity.category == row.slug)
        )
    ).scalar_one()
    if used:
        raise BizException(BizCode.CONFLICT, reason="仍有活动使用该分类，请先停用")
    await db.delete(row)
    log_action(
        db, user, "activity_category.delete", target=f"activity_category:{category_id}",
        ip=get_client_ip(request),
    )
    await db.commit()
    return ok(data={"id": category_id})
