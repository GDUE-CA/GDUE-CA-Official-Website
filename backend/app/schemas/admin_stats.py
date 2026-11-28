"""后台统计 / IP 来源聚合 Pydantic 模型（审计 P2-05：从 api/admin_stats.py 迁入）。"""
from pydantic import BaseModel

from app.schemas.common import UTCDatetime


class QqwryInfo(BaseModel):
    """纯真库属地（中文原文）。"""
    country: str = ""
    province: str = ""
    city: str = ""
    area: str = ""


class IpSourceStat(BaseModel):
    """单个 IP 的访问来源聚合。"""
    ip: str
    region: str
    total: int
    admin_actions: int
    registrations: int
    bugs: int
    last_seen: UTCDatetime | None = None
    # GeoIP 可读属地（离线库缺失/查不到时为 None，前端显示「地区未知」）
    location_zh: str | None = None
    location_en: str | None = None
    # ISO-3166-1 alpha-2 国家代码（大写，前端渲染国旗 + 本地化国名）；非公网 / 查不到为 None
    country_code: str | None = None
    asn: str | None = None
    org: str | None = None
    # 纯真库属地，存在时前端优先展示，点击国名查看国家 / 省 / 市 / area
    qqwry: QqwryInfo | None = None


class AccessStatsOut(BaseModel):
    total_events: int
    unique_ips: int
    top_ips: list[IpSourceStat]


class OverviewOut(BaseModel):
    """仪表盘聚合：各模块待办计数（首屏单请求替代多全量列表）。"""

    activities_total: int
    registrations_total: int
    registrations_pending: int
    bugs_open: int
    resets_pending: int


class TrendsOut(BaseModel):
    """按 UTC 自然日聚合的趋势序列（仪表盘折线 / 迷你图）。

    三个序列长度与 dates 一致，缺失日期补 0；前端按需截取 7 / 30 / 90 天。
    """

    days: int
    dates: list[str]
    registrations: list[int]
    bugs: list[int]
    audit_events: list[int]

