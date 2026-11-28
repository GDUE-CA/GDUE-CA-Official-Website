"""后台概览统计：访问来源（IP 聚合 + 地区分类）。

数据来源：
- audit_logs.ip：后台操作日志（登录、资料修改、审核等，含 IP）
- registrations.submit_ip：活动/社团报名提交 IP
- bug_reports.submit_ip：Bug 反馈提交 IP
- password_reset_requests 无 submit_ip 字段，不参与统计

地区分类（region）：
- loopback：本机回环
- internal：内网（私有地址段）
- public：公网（国家 / ASN 见 country_code / asn / org，来自 app.core.ip_intel）
- invalid：无法解析
"""
from ipaddress import ip_address
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from app.schemas.admin_stats import AccessStatsOut, IpSourceStat, OverviewOut, QqwryInfo, TrendsOut
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import require_permission
from app.core.ip_intel import lookup_many
from app.core.ip_location import resolve_location
from app.db.models import (
    Activity,
    AuditLog,
    BugReport,
    PasswordResetRequest,
    PasswordResetStatus,
    Registration,
    RegistrationStatus,
)
from app.db.session import get_db

router = APIRouter(prefix="/api/admin-stats", tags=["admin-stats"])


def _region(ip: str | None) -> str:
    """IP 地区基础分类。"""
    if not ip:
        return "invalid"
    try:
        addr = ip_address(ip.strip())
    except ValueError:
        return "invalid"
    if addr.is_loopback:
        return "loopback"
    if addr.is_private:
        return "internal"
    return "public"










@router.get("/overview", response_model=OverviewOut)
async def get_overview(
    user: Annotated[dict, Depends(require_permission("dashboard", "view"))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
):
    """仪表盘待办聚合：SQL COUNT 直查，不拉全量列表。"""
    activities_total = (await db.execute(
        select(func.count()).select_from(Activity)
    )).scalar_one()
    registrations_total = (await db.execute(
        select(func.count()).select_from(Registration)
    )).scalar_one()
    registrations_pending = (await db.execute(
        select(func.count()).select_from(Registration)
        .where(Registration.status == RegistrationStatus.PENDING)
    )).scalar_one()
    bugs_open = (await db.execute(
        select(func.count()).select_from(BugReport)
        .where(BugReport.resolved.is_(False))
    )).scalar_one()
    resets_pending = (await db.execute(
        select(func.count()).select_from(PasswordResetRequest)
        .where(PasswordResetRequest.status == PasswordResetStatus.PENDING)
    )).scalar_one()
    return OverviewOut(
        activities_total=activities_total,
        registrations_total=registrations_total,
        registrations_pending=registrations_pending,
        bugs_open=bugs_open,
        resets_pending=resets_pending,
    )


def _daily_counts(rows, dates: list[str]) -> list[int]:
    """把 (date, count) 查询结果按 dates 顺序对齐，缺失日期补 0。"""
    lookup = {}
    for day, count in rows:
        key = str(day)[:10]
        lookup[key] = lookup.get(key, 0) + int(count)
    return [lookup.get(d, 0) for d in dates]


@router.get("/trends", response_model=TrendsOut)
async def get_trends(
    user: Annotated[dict, Depends(require_permission("dashboard", "view"))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    days: Annotated[int, Query(ge=7, le=365)] = 90,
):
    """按 UTC 自然日聚合报名 / Bug / 后台操作趋势（仪表盘折线与迷你图）。

    一次返回最长 90 天（默认），前端按 7 / 30 / 90 天切片，避免切区间重复请求。
    """
    today = datetime.now(timezone.utc).date()
    dates = [(today - timedelta(days=days - 1 - i)).isoformat() for i in range(days)]
    start = datetime.combine(today - timedelta(days=days - 1), datetime.min.time(), tzinfo=timezone.utc)

    reg_rows = (await db.execute(
        select(func.date(Registration.submitted_at), func.count())
        .where(Registration.submitted_at >= start)
        .group_by(func.date(Registration.submitted_at))
    )).all()
    bug_rows = (await db.execute(
        select(func.date(BugReport.created_at), func.count())
        .where(BugReport.created_at >= start)
        .group_by(func.date(BugReport.created_at))
    )).all()
    audit_rows = (await db.execute(
        select(func.date(AuditLog.created_at), func.count())
        .where(AuditLog.created_at >= start)
        .group_by(func.date(AuditLog.created_at))
    )).all()

    return TrendsOut(
        days=days,
        dates=dates,
        registrations=_daily_counts(reg_rows, dates),
        bugs=_daily_counts(bug_rows, dates),
        audit_events=_daily_counts(audit_rows, dates),
    )


@router.get("/access", response_model=AccessStatsOut)
async def get_access_stats(
    user: Annotated[dict, Depends(require_permission("dashboard", "view"))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
):
    """聚合后台操作与游客表单提交的 IP 来源统计（概览页访问来源卡片）。"""
    # 三个来源分别按 IP 聚合：次数 + 最近时间
    audit_rows = await db.execute(
        select(AuditLog.ip, func.count(), func.max(AuditLog.created_at))
        .where(AuditLog.ip.isnot(None))
        .group_by(AuditLog.ip)
    )
    reg_rows = await db.execute(
        select(Registration.submit_ip, func.count(), func.max(Registration.submitted_at))
        .where(Registration.submit_ip.isnot(None))
        .group_by(Registration.submit_ip)
    )
    bug_rows = await db.execute(
        select(BugReport.submit_ip, func.count(), func.max(BugReport.created_at))
        .where(BugReport.submit_ip.isnot(None))
        .group_by(BugReport.submit_ip)
    )

    merged: dict[str, dict] = {}

    def _bump(ip: str, count: int, last, field: str):
        entry = merged.setdefault(ip, {
            "total": 0, "admin_actions": 0, "registrations": 0, "bugs": 0, "last_seen": None,
        })
        entry["total"] += count
        entry[field] += count
        if last is not None and (entry["last_seen"] is None or last > entry["last_seen"]):
            entry["last_seen"] = last

    for ip, cnt, last in audit_rows.all():
        _bump(ip.strip(), cnt, last, "admin_actions")
    for ip, cnt, last in reg_rows.all():
        _bump(ip.strip(), cnt, last, "registrations")
    for ip, cnt, last in bug_rows.all():
        _bump(ip.strip(), cnt, last, "bugs")

    top = sorted(merged.items(), key=lambda kv: kv[1]["total"], reverse=True)[:20]
    intel = await lookup_many([ip for ip, _ in top])
    return AccessStatsOut(
        total_events=sum(e["total"] for e in merged.values()),
        unique_ips=len(merged),
        top_ips=[
            IpSourceStat(
                ip=ip,
                region=_region(ip),
                total=e["total"],
                admin_actions=e["admin_actions"],
                registrations=e["registrations"],
                bugs=e["bugs"],
                last_seen=e["last_seen"],
                location_zh=_geo(ip)[0] or intel[ip].location_zh,
                location_en=_geo(ip)[1] or intel[ip].location_en,
                country_code=intel[ip].country_code,
                asn=intel[ip].asn,
                org=intel[ip].org,
                qqwry=intel[ip].qqwry,
            )
            for ip, e in top
        ],
    )


def _geo(ip: str) -> tuple[str | None, str | None]:
    """单 IP 属地解析（GeoIP 失败时降级为 (None, None)，绝不抛 500）。"""
    try:
        return resolve_location(ip)
    except Exception:
        return (None, None)
