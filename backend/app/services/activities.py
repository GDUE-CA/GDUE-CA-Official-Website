"""活动领域服务：状态推导、报名计数等纯业务逻辑（审计 P2-02 第一步）。

router 只保留参数校验与依赖注入，状态/计数规则集中在此，便于单测与复用。
本模块不依赖 FastAPI，也不做 HTTP 语义（状态码仍由 router 决定）。
"""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import ctx_uid
from app.core.security import Role, role_at_least
from app.db.models import Activity, ActivityEnrol, ActivityStatus

# 访客 / 普通成员可见的活动状态（草稿、归档仅后台可见）
PUBLIC_STATUSES = [ActivityStatus.PUBLISHED, ActivityStatus.REGISTRATION_OPEN, ActivityStatus.ENDED]


def can_see_all(user: dict | None) -> bool:
    """editor 及以上可见全部活动（含草稿/归档）。"""
    return bool(user) and role_at_least(Role.EDITOR, Role(user["role"]))


async def enrol_counts(db: AsyncSession, activity_ids: list[int]) -> dict[int, int]:
    """批量统计活动的一键报名人数（activity_enrols，is_deleted=False）。"""
    if not activity_ids:
        return {}
    rows = await db.execute(
        select(ActivityEnrol.activity_id, func.count())
        .where(
            ActivityEnrol.activity_id.in_(activity_ids),
            ActivityEnrol.is_deleted.is_(False),
        )
        .group_by(ActivityEnrol.activity_id)
    )
    return {aid: cnt for aid, cnt in rows.all()}


async def user_enrolled(db: AsyncSession, user: dict | None, activity_ids: list[int]) -> set[int]:
    """当前登录用户在给定活动集合中已报名（is_deleted=False）的活动 id 集合。"""
    if not user or not activity_ids:
        return set()
    rows = await db.execute(
        select(ActivityEnrol.activity_id).where(
            ActivityEnrol.user_id == ctx_uid(user),
            ActivityEnrol.activity_id.in_(activity_ids),
            ActivityEnrol.is_deleted.is_(False),
        )
    )
    return {aid for aid, in rows.all()}


# ---------- 实时业务状态（P0：后端计算，不存库） ----------
# 优先级：归档/草稿 > 已结束 > 进行中 > 预报名 > 报名中 > 即将进行 > 状态回退
def runtime_status(a: Activity, now_naive: datetime) -> "RuntimeStatus | None":  # noqa: F821
    """按当前 UTC 时间实时计算业务状态（预报名/报名中/即将进行/进行中/已结束）。"""
    from app.schemas.activity import RuntimeStatus

    if a.status == ActivityStatus.ARCHIVED:
        return RuntimeStatus.ARCHIVED
    if a.status == ActivityStatus.DRAFT:
        return RuntimeStatus.DRAFT
    if a.end_at and now_naive > a.end_at:
        return RuntimeStatus.ENDED
    if a.start_at and now_naive >= a.start_at:
        return RuntimeStatus.ONGOING
    if a.register_start and now_naive < a.register_start:
        return RuntimeStatus.PRE_REGISTER
    if a.register_end and now_naive <= a.register_end:
        return RuntimeStatus.REGISTRATION_OPEN
    if a.start_at and now_naive < a.start_at:
        return RuntimeStatus.UPCOMING
    if a.register_start or a.register_end:
        return RuntimeStatus.REGISTRATION_OPEN
    # 关键时间缺失：按数据库状态回退
    return {
        ActivityStatus.PUBLISHED: RuntimeStatus.REGISTRATION_OPEN,
        ActivityStatus.REGISTRATION_OPEN: RuntimeStatus.REGISTRATION_OPEN,
        ActivityStatus.ENDED: RuntimeStatus.ENDED,
    }.get(a.status)


# ---------- 状态自动识别 ----------
# 1. 预报名：now < register_start
# 2. 报名中：register_start ≤ now ≤ register_end
# 3. 即将进行：register_end < now < start_at
# 4. 进行中：start_at ≤ now ≤ end_at
# 5. 已结束：now > end_at
def compute_runtime_status(a: Activity, now_naive: datetime) -> ActivityStatus | None:
    """根据当前时间计算活动运行时状态；None 表示无法自动识别，保留库中原状态。"""
    # 已归档活动不做自动调整
    if a.status == ActivityStatus.ARCHIVED:
        return None
    # 草稿不自动晋升为已发布
    if a.status == ActivityStatus.DRAFT:
        return None
    if not a.end_at:
        return None
    if now_naive > a.end_at:
        return ActivityStatus.ENDED
    if a.start_at and now_naive >= a.start_at:
        return ActivityStatus.PUBLISHED  # 进行中归为 published（兼容现有枚举）
    if a.register_end and now_naive > a.register_end:
        return ActivityStatus.PUBLISHED  # 报名结束但活动未开始 → 仍属 published
    if a.register_start and now_naive < a.register_start:
        return ActivityStatus.PUBLISHED  # 预报名阶段
    if a.register_start and a.register_end and a.register_start <= now_naive <= a.register_end:
        return ActivityStatus.REGISTRATION_OPEN
    return None


async def refresh_status(a: Activity, db: AsyncSession) -> bool:
    """根据当前时间刷新活动状态；若状态改变则更新数据库。返回是否更新。"""
    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    new_status = compute_runtime_status(a, now_naive)
    if new_status is not None and new_status != a.status:
        a.status = new_status
        a.updated_at = datetime.now(timezone.utc)
        return True
    return False
