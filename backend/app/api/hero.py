"""首页 Hero 区块动态配置接口。

公开接口：GET /api/hero —— 按请求 locale 返回解析后的 Hero 配置。
  缓存策略：Redis（KV）缓存整份原始配置（含全部语种），TTL 60s；
  前端页面叠加 Next.js ISR / CDN 缓存。管理员预览走管理端接口，实时读库、不走缓存。

管理接口：
  GET  /api/admin/hero        读取完整配置（全部语种原文，实时读库）
  PUT  /api/admin/hero        更新配置（保存后主动清除 Redis 缓存）
  POST /api/admin/hero/reset  一键恢复默认 Seed 首页主题（清除缓存）

权限：管理端接口需 content 模块 view / manage。
"""
import hashlib
import json
import logging
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import ctx_uid, log_action
from app.core.kv import get_kv
from app.core.locales import LOCALE_FALLBACK_MAP
from app.core.middleware import get_client_ip
from app.core.permissions import require_permission
from app.db.models import (
    Activity,
    ActivityStatus,
    HeroConfig,
    Member,
    MemberTerm,
    SysCollege,
    User,
    UserRole,
)
from app.db.session import get_db
from app.schemas.hero import (
    HeroOut,
    HeroPublicButton,
    HeroPublicOut,
    HeroPublicStat,
    HeroUpdate,
)

logger = logging.getLogger("gdueca.hero")

public_router = APIRouter(prefix="/api/hero", tags=["hero-public"])
admin_router = APIRouter(prefix="/api/admin/hero", tags=["hero-admin"])

# 缓存整份原始配置（含全部语种），键随结构变更递增版本号
HERO_CACHE_KEY = "hero:config:v1"
HERO_CACHE_TTL = 60

# 锁定的 13 个语种（与前端 lib/i18n/locales.generated.ts 一致）
HERO_LOCALES: tuple[str, ...] = (
    "zh-cn", "zh-hk", "zh-mo", "zh-tw", "ja-jp", "ko-kr",
    "en-gb", "en-us", "es-es", "fr-fr", "de-de", "pt-pt", "it-it",
)


def _ml(zh: str, en: str) -> dict[str, str]:
    """多语言文案骨架：zh-cn / en-gb 填默认值，其余语种留空（前端按兜底策略回退 zh-CN）。"""
    return {loc: (zh if loc == "zh-cn" else en if loc == "en-gb" else "") for loc in HERO_LOCALES}


def _L(
    zh_cn: str, zh_hk: str, zh_tw: str, ja_jp: str, ko_kr: str, en_gb: str,
    es_es: str, fr_fr: str, de_de: str, pt_pt: str, it_it: str,
) -> dict[str, str]:
    """13 语种文案（港/澳共用繁体港式用词，en-us 与 en-gb 同文，仅保留区域差异）。"""
    return {
        "zh-cn": zh_cn, "zh-hk": zh_hk, "zh-mo": zh_hk, "zh-tw": zh_tw,
        "ja-jp": ja_jp, "ko-kr": ko_kr, "en-gb": en_gb, "en-us": en_gb,
        "es-es": es_es, "fr-fr": fr_fr, "de-de": de_de, "pt-pt": pt_pt, "it-it": it_it,
    }


def _all(value: str) -> dict[str, str]:
    """数字、年份等无需翻译的字段：铺满 13 语种。"""
    return {loc: value for loc in HERO_LOCALES}


# 默认 Seed 首页主题（全新部署自动载入；管理员可一键恢复）
# 13 语种文案与前端 i18n 的 home.hero / 统计卡口径对齐，保证任何语种首次部署即完整
DEFAULT_HERO_SEED: dict = {
    "background_url": None,
    "background_opacity": 30,
    "background_blur": 8,
    "texts": {
        "zh-cn": {
            "eyebrow": "广东第二师范学院 · 花都校区",
            "title": "计算机协会",
            "subtitle": "服务广大同学，推广校园计算机文化",
            "description": (
                "广东二师计协成立于2008年5月31日，是花都校区学术科技类社团。"
                "我们以每周常规授课、义务维修、网络安全竞赛和电子竞技为特色，提高会员计算机应用水平。"
            ),
        },
        "zh-hk": {
            "eyebrow": "廣東第二師範學院 · 花都校區",
            "title": "計算機協會",
            "subtitle": "服務廣大同學，推廣校園計算機文化",
            "description": (
                "廣東二師計協成立於2008年5月31日，是花都校區學術科技類社團。"
                "我們以每週常規授課、義務維修、網絡安全競賽和電子競技為特色，提高會員計算機應用水平。"
            ),
        },
        "zh-mo": {
            "eyebrow": "廣東第二師範學院 · 花都校區",
            "title": "計算機協會",
            "subtitle": "服務廣大同學，推廣校園計算機文化",
            "description": (
                "廣東二師計協成立於2008年5月31日，是花都校區學術科技類社團。"
                "我們以每週常規授課、義務維修、網絡安全競賽和電子競技為特色，提高會員計算機應用水平。"
            ),
        },
        "zh-tw": {
            "eyebrow": "廣東第二師範學院 · 花都校區",
            "title": "計算機協會",
            "subtitle": "服務廣大同學，推廣校園計算機文化",
            "description": (
                "廣東二師計協成立於2008年5月31日，是花都校區學術科技類社團。"
                "我們以每週常規授課、義務維修、網路安全競賽和電子競技為特色，提高會員計算機應用水準。"
            ),
        },
        "ja-jp": {
            "eyebrow": "広東第二師範学院 · 花都キャンパス",
            "title": "コンピュータ協会",
            "subtitle": "広範な学生への奉仕、キャンパスコンピュータ文化の普及",
            "description": (
                "広東二師計協は2008年5月31日に創立された花都キャンパスの学術・技術系サークルです。"
                "毎週の定例講座、無料修理、サイバーセキュリティコンテスト、eスポーツを特色とし、"
                "会員のコンピュータ応用力向上を目指しています。"
            ),
        },
        "ko-kr": {
            "eyebrow": "광둥제2사범학원 · 화두 캠퍼스",
            "title": "컴퓨터학회",
            "subtitle": "학우들을 위해 봉사하고 캠퍼스 컴퓨터 문화를 확산합니다",
            "description": (
                "광둥2사 컴퓨터학회는 2008년 5월 31일에 설립된 화두 캠퍼스의 학술·기술 동아리입니다. "
                "매주 정규 수업, 무상 수리, 정보 보안 대회, e스포츠를 특색으로 회원의 컴퓨터 활용 능력을 높입니다."
            ),
        },
        "en-gb": {
            "eyebrow": "Guangdong University of Education · Huadu Campus",
            "title": "Computer Association",
            "subtitle": "Serving students, promoting campus computer culture",
            "description": (
                "Founded on May 31, 2008, GDUECA Computer Association is an academic and "
                "technology club on the Huadu Campus. We are known for weekly hands-on "
                "sessions, free repair clinics, anti-fraud cybersecurity competitions, and esports events."
            ),
        },
        "en-us": {
            "eyebrow": "Guangdong University of Education · Huadu Campus",
            "title": "Computer Association",
            "subtitle": "Serving students, promoting campus computer culture",
            "description": (
                "Founded on May 31, 2008, GDUECA Computer Association is an academic and "
                "technology club on the Huadu Campus. We are known for weekly hands-on "
                "sessions, free repair clinics, anti-fraud cybersecurity competitions, and esports events."
            ),
        },
        "es-es": {
            "eyebrow": "Universidad de Educación de Guangdong · Campus Huadu",
            "title": "Asociación de Computación",
            "subtitle": "Al servicio del alumnado, promoviendo la cultura informática en el campus",
            "description": (
                "Fundada el 31 de mayo de 2008, la Asociación de Computación GDUECA es un club académico "
                "y tecnológico del campus Huadu. Somos conocidos por nuestras sesiones prácticas semanales, "
                "los turnos gratuitos de reparación, los concursos de ciberseguridad contra el fraude "
                "y los eventos de deportes electrónicos."
            ),
        },
        "fr-fr": {
            "eyebrow": "Université d'éducation du Guangdong · Campus de Huadu",
            "title": "Association informatique",
            "subtitle": "Au service des étudiants, pour la culture informatique sur le campus",
            "description": (
                "Fondée le 31 mai 2008, l'Association informatique GDUECA est un club académique et technique "
                "du campus de Huadu. Nous sommes connus pour nos séances pratiques hebdomadaires, "
                "nos permanences de réparation gratuite, nos concours de cybersécurité contre la fraude "
                "et nos événements e-sport."
            ),
        },
        "de-de": {
            "eyebrow": "Pädagogische Universität Guangdong · Campus Huadu",
            "title": "Computerverein",
            "subtitle": "Für Studierende da, Campus-Computerkultur fördern",
            "description": (
                "Der GDUECA Computerverein wurde am 31. Mai 2008 gegründet und ist ein akademischer "
                "Technikverein am Campus Huadu. Bekannt sind wir für wöchentliche Praxiskurse, "
                "kostenlose Reparatursprechstunden, Cybersicherheits-Wettbewerbe gegen Betrug "
                "und E-Sport-Veranstaltungen."
            ),
        },
        "pt-pt": {
            "eyebrow": "Universidade de Educação de Guangdong · Campus de Huadu",
            "title": "Associação de Computação",
            "subtitle": "Ao serviço dos estudantes, divulgando a cultura informática no campus",
            "description": (
                "A Associação de Computação da Universidade de Educação de Guangdong, fundada a 31 de maio "
                "de 2008, é uma associação académica e tecnológica do campus de Huadu. Destacamo-nos pelas "
                "aulas semanais, pela reparação gratuita de computadores, pelos concursos de segurança "
                "informática e pelos eSports, elevando as competências informáticas dos membros."
            ),
        },
        "it-it": {
            "eyebrow": "Università di educazione del Guangdong · Campus di Huadu",
            "title": "Associazione informatica",
            "subtitle": "Al servizio degli studenti, per diffondere la cultura informatica nel campus",
            "description": (
                "L'Associazione informatica dell'Università di educazione del Guangdong, fondata il 31 maggio "
                "2008, è un club accademico e tecnologico del campus di Huadu. Ci distinguiamo per le lezioni "
                "settimanali, la riparazione gratuita, le gare di sicurezza informatica e gli eSport, "
                "per migliorare le competenze informatiche dei soci."
            ),
        },
    },
    "buttons": [
        {
            "id": "join-club",
            "label": _L("社团报名", "社團報名", "社團報名", "サークル入会", "동아리 가입",
                        "Club Membership", "Inscripción al club", "Adhésion au club",
                        "Vereinsanmeldung", "Inscrição no clube", "Iscrizione al club"),
            "href": "/join?mode=club", "variant": "default", "enabled": True,
        },
        {
            "id": "join-event",
            "label": _L("活动报名", "活動報名", "活動報名", "イベント参加", "활동 신청",
                        "Activity Registration", "Inscripción a actividades", "Inscription aux activités",
                        "Veranstaltungsanmeldung", "Inscrição em atividades", "Iscrizione alle attività"),
            "href": "/join?mode=event", "variant": "outline", "enabled": True,
        },
        {
            "id": "about",
            "label": _L("关于我们", "關於我們", "關於我們", "私たちについて", "소개",
                        "About Us", "Sobre nosotros", "À propos",
                        "Über uns", "Sobre nós", "Chi siamo"),
            "href": "/about", "variant": "outline", "enabled": True,
        },
    ],
    "stats": [
        {
            "value": _all("0"), "from_value": 0, "metric": "members",
            "label": _L("在册会员", "在冊會員", "在冊會員", "在籍会員", "등록 회원",
                        "Registered Members", "Miembros registrados", "Membres inscrits",
                        "Eingetragene Mitglieder", "Membros registados", "Soci registrati"),
            "enabled": True,
        },
        {
            "value": _all("0"), "from_value": 0, "metric": "events",
            "label": _L("年度活动", "年度活動", "年度活動", "年間活動", "연간 활동",
                        "Annual Events", "Actividades anuales", "Activités par an",
                        "Veranstaltungen pro Jahr", "Atividades por ano", "Attività all'anno"),
            "enabled": True,
        },
        {
            "value": _all("0"), "from_value": 0, "metric": "schools",
            "label": _L("覆盖院系", "覆蓋院系", "覆蓋院系", "カバー学院数", "참여 학부",
                        "Schools Covered", "Facultades cubiertas", "Facultés couvertes",
                        "Abgedeckte Fakultäten", "Faculdades envolvidas", "Facoltà coinvolte"),
            "enabled": True,
        },
        {
            "value": _all("2008"), "from_value": 2026,
            "label": _L("成立年份", "成立年份", "成立年份", "創立年", "설립 연도",
                        "Founded", "Año de fundación", "Année de création",
                        "Gegründet", "Ano de fundação", "Anno di fondazione"),
            "enabled": True,
        },
    ],
}


def _row_to_dict(row: HeroConfig) -> dict:
    """ORM 行 → 原始配置字典（与 DEFAULT_HERO_SEED 同构）。"""
    return {
        "background_url": row.background_url,
        "background_opacity": row.background_opacity,
        "background_blur": row.background_blur,
        "texts": row.texts or {},
        "buttons": row.buttons or [],
        "stats": row.stats or [],
    }


def _candidates(locale: str) -> list[str]:
    """locale 兜底链：自身 → 变体回退语言 → 同语系兜底（中文取简体，其余取英文）。

    非中文语种不再回退到 zh-cn，避免英/日/韩/欧语页面整块显示中文；
    中文语种（zh-tw 等）仍回退 zh-cn 保证可用性。
    """
    chain = [locale]
    fb = LOCALE_FALLBACK_MAP.get(locale)
    if fb:
        chain.append(fb)
    if locale.startswith("zh"):
        chain.extend(["zh-cn", "en-gb"])
    else:
        chain.extend(["en-gb", "zh-cn"])
    return chain


def _pick(mapping: dict, locale: str) -> str:
    """从 {locale: text} 中按兜底链取首个非空值；全空返回空串。"""
    if not isinstance(mapping, dict):
        return ""
    for loc in _candidates(locale):
        v = mapping.get(loc)
        if isinstance(v, str) and v.strip():
            return v
    return ""


# ---------------------------------------------------------------- 自动统计
# Hero 统计卡的数据源：带这些 metric 的卡片不再使用配置里写死的 value，
# 每次公开请求按数据库实时计算；成立年份属于固定史实，继续走手工配置。
_STAT_METRICS = ("members", "schools", "events")

_METRIC_HINTS = {
    "members": ("在册", "会员", "成员", "member"),
    "schools": ("院系", "学院", "school", "college"),
    "events": ("活动", "event"),
}


def _infer_stat_metric(stat: dict) -> str | None:
    """识别统计卡的数据源：优先显式 metric，旧配置则按中英文标签兜底推断。"""
    explicit = str(stat.get("metric") or "").strip().lower()
    if explicit in _STAT_METRICS:
        return explicit
    labels = " ".join(
        str(v).strip().lower()
        for v in (stat.get("label") or {}).values()
        if isinstance(v, str)
    )
    for metric, hints in _METRIC_HINTS.items():
        if any(h in labels for h in hints):
            return metric
    return None


def _norm_name(value: str | None) -> str:
    return " ".join((value or "").split()).casefold()


async def _compute_stat_metrics(db: AsyncSession) -> dict[str, int]:
    """实时统计：在册人数 / 覆盖院系 / 年度活动。

    在册人数 = 账号里带社团身份的活跃用户（社长、副社长、社团管理员、社团成员）
               ∪ 社团通讯录现任且未归档的成员（按姓名去重，兼容只导入花名册、
               还没开通账号的老成员）。
    覆盖院系 = 上述账号的学院 ∪ 通讯录「所在院系」，按名称去重。
    年度活动 = 当前自然年非草稿、未删除的活动数（有开始时间用开始时间，否则用创建时间）。
    """
    account_rows = (await db.execute(
        select(
            User.real_name,
            User.display_name,
            User.username,
            SysCollege.college_name,
        )
        .outerjoin(SysCollege, User.college_id == SysCollege.id)
        .where(
            User.is_active.is_(True),
            or_(
                and_(User.club_position.is_not(None), User.club_position != ""),
                User.role.in_((UserRole.EDITOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)),
            ),
        )
    )).all()

    roster_rows = (await db.execute(
        select(Member.name, Member.department).where(
            Member.archived.is_(False),
            Member.term == MemberTerm.CURRENT,
        )
    )).all()

    account_names = {
        _norm_name(real_name or display_name or username)
        for real_name, display_name, username, _college in account_rows
    }
    roster_names = {_norm_name(name) for name, _dept in roster_rows}
    member_names = {n for n in (account_names | roster_names) if n}

    colleges = {
        (college or "").strip()
        for _real, _display, _username, college in account_rows
        if (college or "").strip()
    }
    colleges |= {
        (dept or "").strip()
        for _name, dept in roster_rows
        if (dept or "").strip()
    }

    year_start = datetime(datetime.now().year, 1, 1)
    year_end = datetime(datetime.now().year + 1, 1, 1)
    event_count = await db.scalar(
        select(func.count())
        .select_from(Activity)
        .where(
            Activity.is_deleted.is_(False),
            Activity.status != ActivityStatus.DRAFT,
            func.coalesce(Activity.start_at, Activity.created_at) >= year_start,
            func.coalesce(Activity.start_at, Activity.created_at) < year_end,
        )
    )

    return {
        "members": len(member_names),
        "schools": len(colleges),
        "events": int(event_count or 0),
    }


def _apply_stat_metrics(stats: list[dict], metrics: dict[str, int]) -> list[dict]:
    """把统计卡的 value 换成实时值（所有语种同值），并开启从 0 滚动。"""
    out: list[dict] = []
    for stat in stats:
        item = dict(stat)
        metric = _infer_stat_metric(item)
        if metric:
            item["metric"] = metric
            count = metrics.get(metric)
            if count is not None:
                item["value"] = {loc: str(count) for loc in HERO_LOCALES}
                item["from_value"] = 0
        out.append(item)
    return out


async def _get_raw(db: AsyncSession) -> dict:
    """读取原始配置：优先 Redis 缓存，未命中则读库（缺行回退默认 Seed）并回填缓存。"""
    kv = get_kv()
    try:
        cached = await kv.get(HERO_CACHE_KEY)
    except Exception:  # noqa: BLE001 —— KV 不可用时静默降级为直接读库
        cached = None
    if cached:
        try:
            return json.loads(cached)
        except (ValueError, TypeError):
            pass
    row = await db.get(HeroConfig, 1)
    raw = _row_to_dict(row) if row else dict(DEFAULT_HERO_SEED)
    try:
        await kv.set(HERO_CACHE_KEY, json.dumps(raw, ensure_ascii=False), HERO_CACHE_TTL)
    except Exception:  # noqa: BLE001
        pass
    return raw


async def _clear_cache() -> None:
    """保存/重置后主动清除缓存，下一次公开请求回源数据库。"""
    try:
        await get_kv().delete(HERO_CACHE_KEY)
    except Exception:  # noqa: BLE001
        pass


# Hero 背景图专用存储目录与限制（图片走魔数嗅验 + 压缩）
_BG_DIR = Path("uploads/hero")
_BG_MAX_BYTES = 8 * 1024 * 1024  # 8MB
_BG_ALLOWED_MIME = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def _delete_bg_file(url: str | None) -> None:
    """删除 uploads/hero/ 下的旧背景文件（防对象存储堆积）；非本目录 URL 一律不动。"""
    if not url or not url.startswith("/uploads/hero/"):
        return
    try:
        p = Path(url.lstrip("/"))
        if p.is_file():
            p.unlink()
    except OSError:
        pass


# ---------- 公开：按 locale 返回 Hero 配置 ----------
@public_router.get("", response_model=HeroPublicOut)
async def get_hero(
    response: Response,
    locale: str | None = Query(default=None, max_length=16, description="显示语言，如 zh-cn；缺失按 zh-cn 兜底"),
    fresh: bool = Query(default=False, description="true = 跳过 Redis 缓存直读数据库（管理员预览用）"),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """首页公开接口：返回按请求 locale 解析后的 Hero 文案、按钮与统计卡片。

    CDN/浏览器缓存：fresh=false 时下发 Cache-Control（60s），与 Redis TTL 对齐；
    fresh=true（管理员预览）时禁用缓存。
    """
    loc = (locale or "zh-cn").lower()
    response.headers["Cache-Control"] = (
        "no-store" if fresh else "public, max-age=60, s-maxage=60"
    )
    response.headers["Vary"] = "Accept-Language"
    if fresh:
        row = await db.get(HeroConfig, 1)
        raw = _row_to_dict(row) if row else dict(DEFAULT_HERO_SEED)
    else:
        raw = await _get_raw(db)
    texts = raw.get("texts") or {}
    texts_loc = texts.get(loc) or {}

    raw_stats = raw.get("stats") or []
    metrics = await _compute_stat_metrics(db) if any(
        _infer_stat_metric(s) for s in raw_stats
    ) else {}
    raw_stats = _apply_stat_metrics(raw_stats, metrics)

    buttons = [
        HeroPublicButton(
            id=b.get("id", ""),
            label=_pick(b.get("label") or {}, loc) or None,
            href=b.get("href", ""),
            variant=b.get("variant", "default"),
            enabled=bool(b.get("enabled", True)),
        )
        for b in (raw.get("buttons") or [])
        if b.get("enabled", True)
    ]
    stats = [
        HeroPublicStat(
            value=_pick(s.get("value") or {}, loc) or None,
            from_value=s.get("from_value"),
            label=_pick(s.get("label") or {}, loc) or None,
            enabled=bool(s.get("enabled", True)),
        )
        for s in raw_stats
        if s.get("enabled", True)
    ]

    def _text(field: str) -> str:
        v = texts_loc.get(field)
        if isinstance(v, str) and v.strip():
            return v
        return _pick({k: (m or {}).get(field, "") for k, m in texts.items()}, loc)

    return HeroPublicOut(
        locale=loc,
        background_url=raw.get("background_url"),
        background_opacity=raw.get("background_opacity", 30),
        background_blur=raw.get("background_blur", 8),
        eyebrow=_text("eyebrow"),
        title=_text("title"),
        subtitle=_text("subtitle"),
        description=_text("description"),
        buttons=buttons,
        stats=stats,
    )


# ---------- 管理：读取完整配置（实时读库，不走缓存） ----------
@admin_router.get("", response_model=HeroOut)
async def admin_get_hero(
    user: dict = Depends(require_permission("content", "view")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(HeroConfig, 1)
    data = _row_to_dict(row) if row else dict(DEFAULT_HERO_SEED)
    data["stats"] = _apply_stat_metrics(
        data.get("stats") or [], await _compute_stat_metrics(db)
    )
    return HeroOut(**data, updated_at=row.updated_at if row else None)


# ---------- 管理：更新配置 ----------
@admin_router.put("", response_model=HeroOut)
async def admin_update_hero(
    req: HeroUpdate,
    request: Request,
    user: dict = Depends(require_permission("content", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(HeroConfig, 1)
    if row is None:
        row = HeroConfig(id=1)
        db.add(row)
    old_bg = row.background_url
    data = req.model_dump()
    row.background_url = data["background_url"]
    row.background_opacity = data["background_opacity"]
    row.background_blur = data["background_blur"]
    row.texts = data["texts"]
    row.buttons = data["buttons"]
    row.stats = data["stats"]
    row.updated_by = ctx_uid(user)
    log_action(db, user, "hero.update", target="hero:1", ip=get_client_ip(request))
    await db.commit()
    await db.refresh(row)
    # 背景图被替换或清除时，清理旧文件（仅 uploads/hero/ 下的资源）
    if old_bg and old_bg != row.background_url:
        _delete_bg_file(old_bg)
    await _clear_cache()
    data = _row_to_dict(row)
    data["stats"] = _apply_stat_metrics(
        data.get("stats") or [], await _compute_stat_metrics(db)
    )
    return HeroOut(**data, updated_at=row.updated_at)


# ---------- 管理：恢复默认 Seed 首页主题 ----------
@admin_router.post("/reset", response_model=HeroOut)
async def admin_reset_hero(
    request: Request,
    user: dict = Depends(require_permission("content", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    row = await db.get(HeroConfig, 1)
    if row is None:
        row = HeroConfig(id=1)
        db.add(row)
    seed = DEFAULT_HERO_SEED
    row.background_url = seed["background_url"]
    row.background_opacity = seed["background_opacity"]
    row.background_blur = seed["background_blur"]
    row.texts = seed["texts"]
    row.buttons = seed["buttons"]
    row.stats = seed["stats"]
    row.updated_by = ctx_uid(user)
    log_action(db, user, "hero.reset", target="hero:1", ip=get_client_ip(request))
    await db.commit()
    await db.refresh(row)
    await _clear_cache()
    data = _row_to_dict(row)
    data["stats"] = _apply_stat_metrics(
        data.get("stats") or [], await _compute_stat_metrics(db)
    )
    return HeroOut(**data, updated_at=row.updated_at)


# ---------- 管理：上传 Hero 背景图 ----------
@admin_router.post("/background")
async def admin_upload_hero_background(
    request: Request,
    file: UploadFile = File(...),
    user: dict = Depends(require_permission("content", "manage")),
    db: AsyncSession = Depends(get_db, scope="function"),
):
    """上传首页 Hero 背景图。

    - MIME 白名单 jpg/png/webp + 魔数嗅验（拒绝伪装的可执行内容）+ 80% 质量压缩
    - 文件名使用内容 sha256 前 16 位（内容变更即 URL 变更，绕过 CDN 旧图缓存）
    - 替换时删除 uploads/hero/ 下的旧文件，避免对象存储堆积
    返回 {url}；随后由 PUT /api/admin/hero 写入配置。
    """
    ext = _BG_ALLOWED_MIME.get(file.content_type or "")
    if not ext:
        raise HTTPException(status_code=415, detail="仅支持 jpg / png / webp 格式图片")
    data = await file.read()
    if len(data) > _BG_MAX_BYTES:
        raise HTTPException(status_code=413, detail="背景图不能超过 8MB")

    from app.core.images import compress_image, sniff_image_ext

    sniffed = sniff_image_ext(data)
    if not sniffed:
        raise HTTPException(status_code=415, detail="文件内容与图片格式不符")
    ext = sniffed.lstrip(".")
    data, final_ext = compress_image(data, sniffed)
    ext = final_ext.lstrip(".")

    _BG_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(data).hexdigest()[:16]
    filename = f"{digest}.{ext}"
    url = f"/uploads/hero/{filename}"
    (_BG_DIR / filename).write_bytes(data)

    log_action(db, user, "hero.background.upload", target="hero:1",
               detail=f"{url} size:{len(data)}", ip=get_client_ip(request))
    await db.commit()
    return {"url": url, "size": len(data)}
