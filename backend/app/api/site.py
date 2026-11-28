"""全站可运营内容配置接口。

公开：GET /api/site-config —— 返回品牌、页脚、联系方式、关于页配置。
管理：GET/PUT /api/admin/site-config —— 后台「站点内容」编辑，content 权限。
数据落在 site_config 单例表（JSON），随同一个数据库备份 / 迁移。
"""
import logging
from copy import deepcopy
from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import ctx_uid, log_action
from app.core.middleware import get_client_ip
from app.core.permissions import require_permission
from app.db.models import SiteConfig
from app.db.session import get_db
from app.schemas.site import SiteConfigOut, SiteConfigUpdate

logger = logging.getLogger("gdueca.site")

public_router = APIRouter(prefix="/api/site-config", tags=["site-config-public"])
admin_router = APIRouter(prefix="/api/admin/site-config", tags=["site-config-admin"])


def _ml(zh: str, en: str) -> dict[str, str]:
    return {"zh-cn": zh, "zh-hk": zh, "zh-mo": zh, "zh-tw": zh, "en-gb": en}


DEFAULT_SITE_CONFIG: dict[str, Any] = {
    "brand": {
        "name": _ml("广东第二师范学院计算机协会", "GDUE Computer Association"),
        "short_name": "GDUECA",
        "tagline": _ml("技术、创意与同伴", "Technology, creativity, and company"),
        "description": _ml(
            "广东二师计协成立于 2008 年，是花都校区学术科技类社团。",
            "Founded in 2008, GDUECA is an academic technology club on the Huadu Campus.",
        ),
        "parent_organization": _ml("广东第二师范学院", "Guangdong University of Education"),
        "logo_text": ">_",
        "logo_url": None,
        "repo_url": "",
    },
    "footer": {
        "description": _ml(
            "服务广大同学，推广校园计算机文化。",
            "Serving students and promoting campus computer culture.",
        ),
        "email": "",
        "address": {},
        "github": {"label": "", "url": ""},
        "qq": {"label": "", "url": ""},
        "wechat": {"label": "", "url": ""},
        "copyright": _ml(
            "© 2008–2026 广东第二师范学院计算机协会",
            "© 2008–2026 GDUE Computer Association",
        ),
        "note": _ml("由计协技术组维护", "Maintained by the GDUECA tech team"),
        "icp": "",
    },
    "about": {
        "timeline": [
            {"year": "2008", "text": _ml("计算机协会成立（2008 年 5 月 31 日，花都校区）", "Computer Association founded on May 31, 2008 (Huadu Campus)")},
            {"year": "2013", "text": _ml("微软“创新之旅”校园巡讲，203 人到场", "Microsoft “Innovation Journey” campus tour with 203 attendees")},
            {"year": "2017", "text": _ml("第四届 LOL 电竞比赛，冠军晋级花都区高校友谊赛", "4th LOL esports tournament; champions advanced to the Huadu inter-university friendly")},
            {"year": "2018", "text": _ml("首届“西普杯”网络安全技术挑战赛（实验楼 702）", "1st “Xipu Cup” cybersecurity challenge (Lab Building 702)")},
            {"year": "2022", "text": _ml("网络安全知识竞赛“慧眼识骗 安全同行”", "“Sharp Eyes Against Fraud” cybersecurity quiz")},
            {"year": "2024", "text": _ml("举办首个周年庆", "First anniversary held")},
        ],
        "departments": [
            {"icon": "calendar-check", "name": _ml("活动部", "Activities"), "description": _ml("策划与执行社团活动", "Plan and run club events")},
            {"icon": "briefcase", "name": _ml("办公室", "Office"), "description": _ml("文件、物资与日常事务", "Documents, supplies, and daily operations")},
            {"icon": "handshake", "name": _ml("外联部", "Liaison"), "description": _ml("校内外合作与资源对接", "Partnerships and external resources")},
            {"icon": "megaphone", "name": _ml("宣传部", "Publicity"), "description": _ml("视觉、内容与社群运营", "Visuals, content, and community")},
            {"icon": "wallet", "name": _ml("财务部", "Finance"), "description": _ml("预算、报销与账目公开", "Budgeting, reimbursement, and transparency")},
            {"icon": "wrench", "name": _ml("义务维修队", "Repair Team"), "description": _ml("为全校同学提供电脑维修", "Free computer repair for the campus")},
        ],
        "teachers": [
            {
                "name": _ml("张谦", "Qian Zhang"),
                "title": _ml("指导老师 · 网络工程教研室主任（2019 年起）", "Advisor · Head of Network Engineering Teaching Office (since 2019)"),
            },
            {
                "name": _ml("张渝荣", "Yurong Zhang"),
                "title": _ml("指导老师 · 计算机科学系（2013—2018 年）", "Advisor · Computer Science Department (2013–2018)"),
            },
        ],
        "honors": [
            {"text": _ml("网络安全知识竞赛获属地街道、派出所好评，申报校“十佳品牌活动”", "Anti-fraud contest praised by local authorities; nominated for Top-10 campus brand events")},
            {"text": _ml("单场知识竞赛报名破千，覆盖两校区 14 个院系", "A single knowledge contest drew 1,000+ registrations across 14 schools on two campuses")},
            {"text": _ml("LOL 电竞校队晋级花都区高校友谊赛与技嘉 GTL 联赛", "LOL esports team advanced to the Huadu inter-university friendly and the Gigabyte GTL league")},
            {"text": _ml("义务维修与二级备考课常年服务全校多院系同学", "Free repair clinics and NCRE prep courses serve students across many schools year-round")},
        ],
        "honors_title": _ml("社团荣誉", "Honors"),
        "honors_subtitle": _ml("一路走来的公开记录", "Public milestones along the way"),
    },
}


def _normalize(data: dict[str, Any]) -> dict[str, Any]:
    """去掉历史遗留的 about.contacts 副本。

    页脚、关于页联系方式现在统一由 footer.email / github / qq / wechat / address
    派生，about.contacts 不再读取，避免同一邮箱或地址存两份。
    """
    clean = deepcopy(data)
    about = clean.get("about")
    if isinstance(about, dict):
        about.pop("contacts", None)
    return clean


def _row_data(row: SiteConfig | None) -> dict[str, Any]:
    data = row.data if row and isinstance(row.data, dict) and row.data else DEFAULT_SITE_CONFIG
    return _normalize(data)


def _preserve_contacts(defaults: dict[str, Any], current: dict[str, Any]) -> dict[str, Any]:
    """恢复默认只重置文案，不覆盖管理员维护的部署字段。

    邮箱 / 地址 / GitHub / QQ / 微信 / 源码仓库属于部署环境数据，服务器迁移
    或换校区时应保留原值，不能因为一次“恢复默认”被清空。
    """
    restored = deepcopy(defaults)
    current_footer = current.get("footer") if isinstance(current.get("footer"), dict) else {}
    for key in ("email", "address", "github", "qq", "wechat", "icp"):
        if key in current_footer:
            restored["footer"][key] = current_footer[key]
    current_brand = current.get("brand") if isinstance(current.get("brand"), dict) else {}
    if "repo_url" in current_brand:
        restored["brand"]["repo_url"] = current_brand["repo_url"]
    return restored


@public_router.get("", response_model=SiteConfigOut)
async def get_site_config(
    response: Response,
    db: AsyncSession = Depends(get_db, scope="function"),
):
    response.headers["Cache-Control"] = "no-store, max-age=0"
    row = await db.get(SiteConfig, 1)
    return SiteConfigOut(data=_row_data(row), updated_at=row.updated_at if row else None)


@admin_router.get("", response_model=SiteConfigOut)
async def admin_get_site_config(
    user: dict = Depends(require_permission("content", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(SiteConfig, 1)
    return SiteConfigOut(data=_row_data(row), updated_at=row.updated_at if row else None)


@admin_router.put("", response_model=SiteConfigOut)
async def admin_update_site_config(
    req: SiteConfigUpdate,
    request: Request,
    user: dict = Depends(require_permission("content", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(SiteConfig, 1)
    if row is None:
        row = SiteConfig(id=1)
        db.add(row)
    row.data = req.data
    row.updated_by = ctx_uid(user)
    log_action(db, user, "site_config.update", target="site_config:1", ip=get_client_ip(request))
    await db.commit()
    await db.refresh(row)
    return SiteConfigOut(data=_row_data(row), updated_at=row.updated_at)


@admin_router.post("/reset", response_model=SiteConfigOut)
async def admin_reset_site_config(
    request: Request,
    user: dict = Depends(require_permission("content", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(SiteConfig, 1)
    if row is None:
        row = SiteConfig(id=1)
        db.add(row)
    current = _row_data(row)
    row.data = _preserve_contacts(DEFAULT_SITE_CONFIG, current)
    row.updated_by = ctx_uid(user)
    log_action(db, user, "site_config.reset", target="site_config:1", ip=get_client_ip(request))
    await db.commit()
    await db.refresh(row)
    return SiteConfigOut(data=_row_data(row), updated_at=row.updated_at)
