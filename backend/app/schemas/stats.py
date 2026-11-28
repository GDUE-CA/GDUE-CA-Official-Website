"""报名统计 Pydantic 模型（审计 P2-05：从 api/stats.py 迁入）。"""
from pydantic import BaseModel

from app.schemas.common import UTCDatetime


class ActivityStatOut(BaseModel):
    """单个活动的报名统计快照（含活动名便于展示）。"""
    activity_id: int
    activity_name: str
    total: int
    pending: int
    approved: int
    rejected: int
    checked_in: int
    generated_at: UTCDatetime | None = None


class ActivityLiveStatOut(BaseModel):
    """进行中活动的实时报名计数（直接聚合 registrations，非快照）。"""
    activity_id: int
    activity_name: str
    status: str
    total: int
    pending: int
    approved: int
    rejected: int
    checked_in: int


class RecruitmentGroupStat(BaseModel):
    """一个分组维度（部门 / 学院）的计数。"""
    key: str
    total: int
    pending: int
    approved: int
    rejected: int


class RecruitmentStatsOut(BaseModel):
    registration_type: str = "club"
    total: int
    by_position: list[RecruitmentGroupStat]
    by_college: list[RecruitmentGroupStat]
    by_status: list[RecruitmentGroupStat]
