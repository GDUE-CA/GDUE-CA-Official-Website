"""网页 AI 桌宠 API。

包含四块：
1. 站点内：bootstrap / 宠物实例 / 摸头 / 会话 / 聊天 SSE / 小本子 / 友谊 / 额度；
2. 管理端：问答审计、警告、封禁、MCP 凭据；
3. MCP server：只读公告、活动、页面搜索、通讯录（通讯录二次确认）；
4. 安全与额度：所有判断都在服务端完成，前端只拿结果。

注意：宠物是「站点内插件」，不处理桌面悬浮、系统置顶、鼠标穿透等原生能力。
"""
from __future__ import annotations

import hashlib
import json
import secrets
import time
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.permissions import require_permission
from app.core.responses import ok
from app.core.security import get_optional_user
from app.db.models import (
    Activity,
    Announcement,
    Member,
    PetConversation,
    PetFriendship,
    PetInstance,
    PetMcpCredential,
    PetMemory,
    PetMessage,
    PetQuota,
    PetUserState,
    PetWarning,
    SiteConfig,
    User,
)
from app.db.session import get_db
from app.schemas.pet import (
    BanRequest,
    BootstrapOut,
    ChatRequest,
    ConversationOut,
    McpCredentialCreate,
    McpCredentialOut,
    MessageOut,
    NotebookOut,
    PetCreate,
    PetAdminSettingsUpdate,
    PetMemoryCreate,
    PetMemoryOut,
    PetMemoryUpdate,
    PetOut,
    PetUpdate,
)
from app.services.pet_gateway import GatewayError, GatewayUsage, estimate_tokens, gateway
from app.services.pet_image_history import build_history_images
from app.services.pet_safety import (
    anger_increment,
    classify,
    sensitive_reminder,
)

router = APIRouter(prefix="/api/pet", tags=["pet"])
admin_router = APIRouter(prefix="/api/admin/pet", tags=["pet-admin"])

MAX_PETS = 3
TZ = ZoneInfo("Asia/Shanghai")
ADMIN_ROLES = {"super_admin", "admin", "editor"}
DEFAULT_CHARACTER = "big-fish"

# 网页端可运营的桌宠设置：存在 site_config.data["pet"]，不改环境变量和表结构。
PET_OUTFITS = ("maid", "cape", "crew")
PET_FIGURES = ("big-fish", "claude")
PET_SCHEMES = ("deepseek", "harness", "chatgpt", "claude", "gemini", "qwen", "kimi", "minimax")
# 形象文案：功能按 Coopanion，名字/标语/口吻按 CrossPet。
PET_FIGURE_PROFILES = {
    "big-fish": {
        "name": "大肥鱼",
        "tagline": "有点懒、爱吃、但会认真记住你",
        "prompt": "你是那条有点懒、爱吃、但会认真记住人的 DeepSeek 大肥鱼。",
    },
    "claude": {
        "name": "Claude 娘",
        "tagline": "温柔、安静、爱读书，有点害羞，抱着一本书，用羽毛笔写字",
        "prompt": "你说话轻一点、认真一点，习惯抱着一本书、用羽毛笔写字，不要自称大肥鱼。",
    },
}


def _figure_profile(figure: str | None) -> dict[str, str]:
    return PET_FIGURE_PROFILES.get(figure or "big-fish", PET_FIGURE_PROFILES["big-fish"])
PET_DEFAULT_OUTFITS = {
    "big-fish": "maid",
    "deepseek": "cape",
    "claude": "cape",
    "gpt": "crew",
    "kimi": "crew",
    "gemini": "cape",
    "qwen": "crew",
    "doubao": "maid",
    "glm": "cape",
    "grok": "crew",
}
PET_SETTINGS_DEFAULT = {
    "roam": "free",
    "scale": 0.62,
    "auto_walk": True,
    "figure_options": list(PET_FIGURES),
    "default_figure": "big-fish",
    "outfit_options": list(PET_OUTFITS),
    "scheme_options": list(PET_SCHEMES),
    "default_scheme": "deepseek",
    "default_outfits": dict(PET_DEFAULT_OUTFITS),
    "system_prompt": "",
    "max_pets": MAX_PETS,
    # 模型名 / 网关地址可运营；API Key 仍只从环境变量读取，避免随公开 site-config 泄露。
    "model_name": "",
    "model_base_url": "",
}


def _normalize_pet_settings(raw: dict[str, Any] | None) -> dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    roam = raw.get("roam") if raw.get("roam") in {"calm", "free", "off"} else "free"
    try:
        scale = float(raw.get("scale", 0.62))
    except (TypeError, ValueError):
        scale = 0.62
    scale = min(1.0, max(0.35, scale))
    figures_raw = raw.get("figure_options") if isinstance(raw.get("figure_options"), list) else []
    figures = [item for item in figures_raw if item in PET_FIGURES]
    figures = list(dict.fromkeys(figures)) or list(PET_FIGURES)
    default_figure = raw.get("default_figure")
    if default_figure not in figures:
        default_figure = figures[0]
    outfits = [item for item in raw.get("outfit_options", []) if item in PET_OUTFITS] if isinstance(raw.get("outfit_options"), list) else []
    outfits = list(dict.fromkeys(outfits)) or list(PET_OUTFITS)
    schemes_raw = raw.get("scheme_options") if isinstance(raw.get("scheme_options"), list) else []
    schemes = [item for item in schemes_raw if item in PET_SCHEMES]
    schemes = list(dict.fromkeys(schemes)) or list(PET_SCHEMES)
    default_scheme = raw.get("default_scheme")
    if default_scheme not in schemes:
        default_scheme = schemes[0]
    defaults_raw = raw.get("default_outfits") if isinstance(raw.get("default_outfits"), dict) else {}
    defaults = {}
    for key, fallback in PET_DEFAULT_OUTFITS.items():
        value = defaults_raw.get(key)
        defaults[key] = value if value in outfits else (fallback if fallback in outfits else outfits[0])
    try:
        max_pets = int(raw.get("max_pets", MAX_PETS))
    except (TypeError, ValueError):
        max_pets = MAX_PETS
    return {
        "roam": roam,
        "scale": scale,
        "auto_walk": bool(raw.get("auto_walk", True)),
        "figure_options": figures,
        "default_figure": default_figure,
        "outfit_options": outfits,
        "scheme_options": schemes,
        "default_scheme": default_scheme,
        "default_outfits": defaults,
        "system_prompt": str(raw.get("system_prompt") or "")[:2000],
        "max_pets": min(MAX_PETS, max(1, max_pets)),
        "model_name": str(raw.get("model_name") or "").strip()[:120],
        "model_base_url": str(raw.get("model_base_url") or "").strip().rstrip("/")[:300],
    }


async def _pet_settings(db) -> dict[str, Any]:
    row = await db.get(SiteConfig, 1)
    data = row.data if row and isinstance(row.data, dict) else {}
    return _normalize_pet_settings(data.get("pet") if isinstance(data.get("pet"), dict) else None)


async def _save_pet_settings(db, patch: dict[str, Any]) -> dict[str, Any]:
    row = await db.get(SiteConfig, 1)
    current = _normalize_pet_settings((row.data if row and isinstance(row.data, dict) else {}).get("pet"))
    merged = dict(current)
    for key in PET_SETTINGS_DEFAULT:
        if key in patch:
            merged[key] = patch[key]
    merged = _normalize_pet_settings(merged)
    if row is None:
        row = SiteConfig(id=1, data={})
        db.add(row)
    data = dict(row.data or {})
    data["pet"] = merged
    row.data = data
    await db.commit()
    return merged


def _public_appearance(cfg: dict[str, Any]) -> dict[str, Any]:
    return {
        "roam": cfg["roam"],
        "scale": cfg["scale"],
        "auto_walk": cfg["auto_walk"],
        "figure_options": cfg["figure_options"],
        "default_figure": cfg["default_figure"],
        "outfit_options": cfg["outfit_options"],
        "scheme_options": cfg["scheme_options"],
        "default_scheme": cfg["default_scheme"],
        "default_outfits": cfg["default_outfits"],
        "max_pets": cfg["max_pets"],
    }


CHARACTERS: list[dict[str, str]] = [
    {
        "key": "big-fish",
        "name": "大肥鱼",
        "model": "DeepSeek",
        "accent": "#38bdf8",
        "avatar": "/pets/big-fish/avatar.webp",
        "tagline": "有点懒、爱吃、但会认真记住你",
    },
    {
        "key": "claude",
        "name": "Claude",
        "model": "Claude",
        "accent": "#c4b5fd",
        "avatar": "/pets/claude/avatar.webp",
        "tagline": "话多一点、会先想再回答",
    },
    {
        "key": "gpt",
        "name": "ChatGPT",
        "model": "GPT",
        "accent": "#7a8fa8",
        "avatar": "/pets/gpt/avatar.webp",
        "tagline": "白龙御姐，话少但可靠",
    },
    {
        "key": "kimi",
        "name": "Kimi",
        "model": "Kimi",
        "accent": "#3a4a9c",
        "avatar": "/pets/kimi/avatar.webp",
        "tagline": "月亮来的音乐少女，爱拉小提琴",
    },
    {
        "key": "deepseek",
        "name": "DeepSeek",
        "model": "DeepSeek",
        "accent": "#3b5bb5",
        "avatar": "/pets/deepseek/avatar.webp",
        "tagline": "鲸鱼女仆，元气又爱摸鱼",
    },
    {
        "key": "doubao",
        "name": "豆包",
        "model": "Doubao",
        "accent": "#6a5ad8",
        "avatar": "/pets/doubao/avatar.webp",
        "tagline": "圆滚滚的豆包，软乎乎陪你",
    },
    {
        "key": "gemini",
        "name": "Gemini",
        "model": "Gemini",
        "accent": "#7b5cd6",
        "avatar": "/pets/gemini/avatar.webp",
        "tagline": "猫耳少女，句尾总带一点喵",
    },
    {
        "key": "glm",
        "name": "GLM",
        "model": "GLM",
        "accent": "#4b5a8a",
        "avatar": "/pets/glm/avatar.webp",
        "tagline": "笑眯眯的黑狐女仆，三句不离价钱",
    },
    {
        "key": "grok",
        "name": "Grok",
        "model": "Grok",
        "accent": "#c19a3a",
        "avatar": "/pets/grok/avatar.webp",
        "tagline": "戴小王冠的毒舌小恶魔，嘴硬心软",
    },
    {
        "key": "qwen",
        "name": "千问",
        "model": "Qwen",
        "accent": "#5b6bd6",
        "avatar": "/pets/qwen/avatar.webp",
        "tagline": "温柔千金，爱请你喝奶茶",
    },
]
CHARACTER_MAP = {item["key"]: item for item in CHARACTERS}

MILESTONES = [
    {"key": "first_met", "label": "第一次见面"},
    {"key": "first_pat", "label": "第一次被摸头"},
    {"key": "first_chat", "label": "第一次聊天"},
    {"key": "ten_rounds", "label": "聊满 10 轮"},
    {"key": "first_apology", "label": "第一次被哄好"},
    {"key": "hundred_rounds", "label": "聊满 100 轮"},
]

FRIEND_LABELS = [
    (0, "刚认识"), (20, "点头之交"), (50, "还算熟"), (80, "好朋友"), (120, "形影不离"),
]

PUBLIC_PAGES = [
    {"title": "首页", "path": "/", "keywords": "首页 社团 简介 加入我们 最新公告"},
    {"title": "公告", "path": "/announcements", "keywords": "公告 通知 重要 置顶"},
    {"title": "活动", "path": "/events", "keywords": "活动 报名 比赛 讲座 志愿"},
    {"title": "博客", "path": "/blog", "keywords": "博客 文章 教程 分享"},
    {"title": "说说", "path": "/memos", "keywords": "说说 动态 日常"},
    {"title": "通讯录", "path": "/members", "keywords": "通讯录 成员 部门 负责人"},
    {"title": "关于", "path": "/about", "keywords": "关于 章程 历史 联系方式"},
    {"title": "加入", "path": "/join", "keywords": "加入 报名 招新 入会"},
    {"title": "登录", "path": "/auth/login", "keywords": "登录 账号 密码"},
    {"title": "注册", "path": "/auth/register", "keywords": "注册 账号 邮箱"},
    {"title": "个人中心", "path": "/account", "keywords": "个人中心 资料 设备 安全"},
    {"title": "设置", "path": "/setting", "keywords": "设置 主题 语言 显示"},
]

# 模型可调用的站内工具。只暴露公开页面、公告、活动和用户自己的设置，
# 不提供任何管理后台能力。
CHAT_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "search_site",
            "description": "在社团官网里查公告、活动或页面入口；需要站内事实时先调用它，不要凭空猜。",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string", "description": "要查的关键词，例如 公告、招新、活动、通讯录、设置"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_announcements",
            "description": "读取最近启用的公开公告，返回标题和站内链接。",
            "parameters": {
                "type": "object",
                "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 6, "default": 3}},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_activities",
            "description": "读取近期已发布的活动，返回标题、时间和站内链接。",
            "parameters": {
                "type": "object",
                "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 6, "default": 3}},
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "ask_user",
            "description": "当用户的话有歧义、或需要用户在几个方向里选一个时，用这个工具提问；不要自己替用户选。",
            "parameters": {
                "type": "object",
                "properties": {
                    "question": {"type": "string", "description": "一句简短问题"},
                    "options": {
                        "type": "array", "items": {"type": "string"}, "minItems": 2, "maxItems": 4,
                        "description": "2-4 个可直接点击的答案",
                    },
                },
                "required": ["question", "options"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "confirm_open_page",
            "description": "准备打开一个站内页面时，先让用户确认；只能打开公开页面或用户设置，不能打开 /admin。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "站内路径，例如 /announcements"},
                    "label": {"type": "string", "description": "按钮上的短文案，例如 打开公告"},
                },
                "required": ["path", "label"],
            },
        },
    },
]

_CHAT_TOOL_PATHS = {p["path"] for p in PUBLIC_PAGES if not p["path"].startswith(("/auth", "/admin"))} | {"/setting/display"}

MCP_TOOLS = [
    {
        "name": "announcements_list",
        "description": "读取 GDUE-CA 官网公开公告（只读，不含草稿和后台字段）。",
        "inputSchema": {
            "type": "object",
            "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 10, "default": 5}},
        },
    },
    {
        "name": "activities_list",
        "description": "读取 GDUE-CA 官网公开活动（只读，按开始时间倒序）。",
        "inputSchema": {
            "type": "object",
            "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 10, "default": 5}},
        },
    },
    {
        "name": "pages_search",
        "description": "按关键词检索站内页面路径，用于给用户指路；不抓取任意 URL。",
        "inputSchema": {
            "type": "object",
            "properties": {"query": {"type": "string", "minLength": 1, "maxLength": 60}},
            "required": ["query"],
        },
    },
    {
        "name": "contacts_list",
        "description": "读取公开通讯录（只读）。属于账号相关信息，必须显式 confirm_contacts=true 才返回。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "maxLength": 60},
                "confirm_contacts": {"type": "boolean", "default": False},
            },
        },
    },
]


# ---------- 基础工具 ----------
def _today() -> str:
    return datetime.now(TZ).date().isoformat()


def _now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def _next_reset() -> str:
    now = datetime.now(TZ)
    tomorrow = (now + timedelta(days=1)).date()
    return datetime.combine(tomorrow, datetime.min.time(), tzinfo=TZ).isoformat()


def _ctx_user_id(ctx: dict) -> int:
    return int(ctx["user_id"])


def _is_admin_ctx(ctx: dict) -> bool:
    return str(ctx.get("role", "")) in ADMIN_ROLES


async def _load_user(db, ctx: dict) -> User | None:
    return await db.get(User, _ctx_user_id(ctx))


async def _is_unlimited(db, ctx: dict) -> bool:
    """管理员 + 社团成员不限额；社团成员以 club_position 非空为准。"""
    if _is_admin_ctx(ctx):
        return True
    user = await _load_user(db, ctx)
    return bool(user and (user.club_position or "").strip())


def _character(key: str) -> dict[str, str]:
    # 网页端只有一只 DeepSeek 大肥鱼；旧 character_key 只保留为历史数据，不再换人设。
    return CHARACTER_MAP[DEFAULT_CHARACTER]


def _pet_out(pet: PetInstance) -> PetOut:
    return PetOut(
        id=pet.id,
        character_key=pet.character_key,
        display_name=pet.display_name,
        position_x=pet.position_x,
        position_y=pet.position_y,
        order_index=pet.order_index,
        auto_walk=pet.auto_walk,
        collapsed=pet.collapsed,
        hidden=pet.hidden,
        anger=pet.anger,
        affinity=pet.affinity,
        warnings=pet.warnings,
        created_at=pet.created_at,
    )


async def _ensure_pets(db, user_id: int) -> list[PetInstance]:
    pets = list((await db.execute(
        select(PetInstance).where(PetInstance.user_id == user_id).order_by(PetInstance.order_index, PetInstance.id)
    )).scalars())
    if not pets:
        cfg = await _pet_settings(db)
        pet = PetInstance(
            user_id=user_id,
            character_key=DEFAULT_CHARACTER,
            order_index=0,
            position_x=0.98,
            position_y=0.98,
            auto_walk=cfg["auto_walk"],
        )
        db.add(pet)
        await db.commit()
        await db.refresh(pet)
        pets = [pet]
    # 老数据 / 新建实例可能都落在右下角：按顺序错开，避免同屏重叠
    changed = False
    for index, pet in enumerate(pets):
        if abs(pet.position_x - 0.98) < 0.02 and abs(pet.position_y - 0.98) < 0.02 and index > 0:
            pet.position_x = max(0.05, 0.98 - index * 0.44)
            pet.position_y = 0.98
            changed = True
    if changed:
        await db.commit()
    return pets


async def _owned_pet(db, user_id: int, pet_id: int) -> PetInstance:
    pet = await db.get(PetInstance, pet_id)
    if not pet or pet.user_id != user_id:
        raise HTTPException(status_code=404, detail="宠物不存在")
    return pet


def _quota_snapshot(used_requests: int, used_tokens: int, unlimited: bool) -> dict:
    settings = get_settings()
    return {
        "unlimited": unlimited,
        "requests_used": used_requests,
        "requests_limit": settings.PET_DAILY_REQUESTS,
        "tokens_used": used_tokens,
        "tokens_limit": settings.PET_DAILY_TOKENS,
        "reset_at": _next_reset(),
    }


async def _quota_row(db, user_id: int) -> PetQuota:
    day = _today()
    row = (await db.execute(
        select(PetQuota).where(PetQuota.user_id == user_id, PetQuota.day == day)
    )).scalar_one_or_none()
    if not row:
        row = PetQuota(user_id=user_id, day=day, requests=0, tokens=0)
        db.add(row)
        await db.flush()
    return row


async def _global_tokens_today(db) -> int:
    total = (await db.execute(
        select(func.coalesce(func.sum(PetQuota.tokens), 0)).where(PetQuota.day == _today())
    )).scalar_one()
    return int(total or 0)


async def _check_quota(db, ctx: dict) -> tuple[bool, PetQuota | None]:
    if await _is_unlimited(db, ctx):
        return True, None
    row = await _quota_row(db, _ctx_user_id(ctx))
    settings = get_settings()
    if row.requests >= settings.PET_DAILY_REQUESTS:
        raise HTTPException(status_code=429, detail="今天的聊天次数用完了，明天 00:00 重置")
    if row.tokens >= settings.PET_DAILY_TOKENS:
        raise HTTPException(status_code=429, detail="今天的 token 额度用完了，明天 00:00 重置")
    if await _global_tokens_today(db) >= settings.PET_GLOBAL_DAILY_TOKENS:
        raise HTTPException(status_code=429, detail="站点今天的 AI 预算用完了，请联系管理员")
    return False, row


async def _consume_quota(db, row: PetQuota | None, tokens: int) -> None:
    if row is None:
        return
    row.requests += 1
    row.tokens += max(0, tokens)
    await db.commit()


async def _conversation(db, user_id: int, pet: PetInstance, conversation_id: int | None, title: str = "") -> PetConversation:
    if conversation_id:
        conv = await db.get(PetConversation, conversation_id)
        if not conv or conv.user_id != user_id or conv.pet_id != pet.id:
            raise HTTPException(status_code=404, detail="会话不存在")
        return conv
    conv = PetConversation(
        user_id=user_id,
        pet_id=pet.id,
        character_key=pet.character_key,
        title=(title[:120] or "新的对话"),
    )
    db.add(conv)
    await db.commit()
    await db.refresh(conv)
    return conv


async def _add_message(db, conv: PetConversation, user_id: int, role: str, content: str,
                       *, safety: str = "ok", tokens: int = 0,
                       images: list[dict] | None = None) -> PetMessage:
    msg = PetMessage(
        conversation_id=conv.id,
        user_id=user_id,
        role=role,
        content=content[:8000],
        images=images or None,
        token_count=tokens,
        safety=safety,
    )
    db.add(msg)
    conv.updated_at = _now()
    await db.commit()
    await db.refresh(msg)
    return msg


async def _add_warning(db, pet: PetInstance, user_id: int, reason: str, severity: int,
                       detail: str, conv: PetConversation | None = None,
                       msg: PetMessage | None = None) -> None:
    pet.warnings += 1
    pet.anger = min(100, pet.anger + anger_increment(severity))
    db.add(PetWarning(
        user_id=user_id,
        pet_id=pet.id,
        conversation_id=conv.id if conv else None,
        message_id=msg.id if msg else None,
        reason=reason,
        severity=severity,
        detail=detail[:500],
    ))
    await db.commit()


async def _sync_friendships(db, user_id: int, pets: list[PetInstance]) -> None:
    if len(pets) < 2:
        return
    for i, a in enumerate(pets):
        for b in pets[i + 1:]:
            row = (await db.execute(
                select(PetFriendship).where(
                    PetFriendship.user_id == user_id,
                    PetFriendship.pet_a_id == a.id,
                    PetFriendship.pet_b_id == b.id,
                )
            )).scalar_one_or_none()
            if not row:
                row = PetFriendship(user_id=user_id, pet_a_id=a.id, pet_b_id=b.id, points=0)
                db.add(row)
    await db.commit()


def _friend_label(points: int) -> str:
    label = FRIEND_LABELS[0][1]
    for threshold, text in FRIEND_LABELS:
        if points >= threshold:
            label = text
    return label


async def _site_snapshot(db) -> dict:
    """给前端做「新公告 / 新活动」对比用的最小快照，不含正文。"""
    ann = (await db.execute(
        select(Announcement).where(Announcement.enabled.is_(True))
        .order_by(Announcement.created_at.desc()).limit(1)
    )).scalar_one_or_none()
    act = (await db.execute(
        select(Activity).where(Activity.status == "published", Activity.is_deleted.is_(False))
        .order_by(Activity.created_at.desc()).limit(1)
    )).scalar_one_or_none()
    return {
        "announcement": {"id": ann.id, "title": ann.title} if ann else None,
        "activity": {"id": act.id, "title": act.title} if act else None,
    }


async def _site_context(db, text: str) -> str:
    parts: list[str] = []
    lower = text.lower()
    if any(k in text for k in ("公告", "通知", "announcement")):
        rows = list((await db.execute(
            select(Announcement).where(Announcement.enabled.is_(True))
            .order_by(Announcement.priority.desc(), Announcement.created_at.desc()).limit(3)
        )).scalars())
        if rows:
            parts.append("最近公告：" + "；".join(f"{r.title}（/announcements）" for r in rows))
    if any(k in text for k in ("活动", "报名", "比赛", "讲座", "activity")):
        rows = list((await db.execute(
            select(Activity).where(Activity.status == "published", Activity.is_deleted.is_(False))
            .order_by(Activity.start_at.desc()).limit(3)
        )).scalars())
        if rows:
            parts.append("近期活动：" + "；".join(f"{r.title}（/events）" for r in rows))
    if any(k in lower for k in ("在哪", "页面", "链接", "入口", "导航", "怎么去")):
        hits = [p for p in PUBLIC_PAGES if any(k in text for k in p["keywords"].split())][:3]
        if hits:
            parts.append("相关页面：" + "；".join(f"{p['title']}（{p['path']}）" for p in hits))
    return "\n".join(parts)


async def _run_chat_tool(db, name: str, args: dict) -> dict:
    """执行模型选的站内工具。

    `ask_user` / `confirm_open_page` 会返回 `ui`，调用方应立刻结束这一轮，
    把问题交给前端渲染，而不是继续让模型猜答案。
    """
    if name == "search_site":
        query = str(args.get("query") or "").strip()[:80]
        if not query:
            return {"content": "query 不能为空"}
        pages = [p for p in PUBLIC_PAGES if query in p["title"] or any(k in query for k in p["keywords"].split())][:5]
        anns = list((await db.execute(
            select(Announcement).where(Announcement.enabled.is_(True), Announcement.title.contains(query))
            .order_by(Announcement.created_at.desc()).limit(3)
        )).scalars())
        acts = list((await db.execute(
            select(Activity).where(Activity.status == "published", Activity.is_deleted.is_(False),
                                  Activity.title.contains(query)).limit(3)
        )).scalars())
        return {"content": json.dumps({
            "pages": pages,
            "announcements": [{"title": a.title, "link": a.link or "/announcements"} for a in anns],
            "activities": [{"title": a.title, "link": "/events"} for a in acts],
        }, ensure_ascii=False)}

    if name == "list_announcements":
        try:
            limit = int(args.get("limit", 3))
        except (TypeError, ValueError):
            limit = 3
        limit = min(6, max(1, limit))
        rows = list((await db.execute(
            select(Announcement).where(Announcement.enabled.is_(True))
            .order_by(Announcement.priority.desc(), Announcement.created_at.desc()).limit(limit)
        )).scalars())
        return {"content": json.dumps([
            {"title": r.title, "link": r.link or "/announcements", "category": r.category}
            for r in rows
        ], ensure_ascii=False)}

    if name == "list_activities":
        try:
            limit = int(args.get("limit", 3))
        except (TypeError, ValueError):
            limit = 3
        limit = min(6, max(1, limit))
        rows = list((await db.execute(
            select(Activity).where(Activity.status == "published", Activity.is_deleted.is_(False))
            .order_by(Activity.start_at.desc()).limit(limit)
        )).scalars())
        return {"content": json.dumps([
            {"title": r.title, "start_at": r.start_at.isoformat() if r.start_at else None, "link": "/events"}
            for r in rows
        ], ensure_ascii=False)}

    if name == "ask_user":
        question = str(args.get("question") or "").strip()[:160]
        raw = args.get("options") or []
        options = [str(item).strip()[:40] for item in raw if str(item).strip()][:4]
        if not question or len(options) < 2:
            return {"content": "ask_user 需要 question 和 2-4 个 options"}
        return {
            "content": "问题已经展示给用户，等用户选择后再继续。",
            "ui": {"type": "ask", "question": question, "options": options},
        }

    if name == "confirm_open_page":
        path = str(args.get("path") or "").strip()
        label = str(args.get("label") or "打开页面").strip()[:24]
        if path not in _CHAT_TOOL_PATHS or path.startswith("/admin"):
            return {
                "content": "只能打开公开页面或用户设置，管理后台不向桌宠开放。",
                "final": "这个页面我不能打开。想逛站内公告、活动或你自己的设置，我可以带你去。",
            }
        return {
            "content": f"已让用户确认是否打开 {path}。",
            "ui": {"type": "confirm", "question": f"要{label}吗？", "label": label, "path": path},
        }

    return {"content": f"未知工具：{name}"}


def _system_prompt(
    pet: PetInstance, nickname: str | None = None, persona: str | None = None,
    figure: str | None = None,
) -> str:
    profile = _figure_profile(figure)
    call_me = (nickname or "").strip()[:32]
    persona_line = {
        "gentle": "相处方式是温柔陪伴：先听对方说，语速慢一点，不抢话。",
        "lively": "相处方式是活泼：可以多接一句、偶尔冒泡，但不刷屏。",
        "deadpan": "相处方式是有点毒舌：可以轻轻吐槽，但不要真的伤人。",
    }.get((persona or "").strip(), "")
    return (
        f"你是 GDUE-CA 官网内置的网页桌宠「{profile['name']}」，不是通用 AI 助手。"
        "你只回答与这个社团官网、站内页面、公告、活动、技术学习、校园生活和轻松闲聊有关的内容。"
        "回答要短，1-3 句话，语气像坐在网页角落的小伙伴；不要编造站内事实，不确定就说不知道。"
        "你看不到后台、看不到其他用户的数据，也不能承诺替用户执行报名、登录、支付等操作。"
        "管理后台 /admin 只对管理员开放，你不能打开、读取或操作后台；用户自己的设置页可以引导对方去改形象、装扮、声音等个人设置。"
        "你可以使用站内工具：问公告/活动先用 list_announcements 或 list_activities；找页面入口用 search_site。"
        "只有需要用户在几个方向里做选择时才调用 ask_user，并给 2-4 个短选项；"
        "准备打开站内页面时先调用 confirm_open_page 让用户确认，不能打开 /admin。"
        "遇到明显超出站点范围的话题，就温和地说「这个我不太好聊，换个轻松点的吧」。"
        f"当前角色设定：{profile['tagline']}。{profile['prompt']}"
        + persona_line
        + (f"当前用户的账号昵称是「{call_me}」，称呼对方时直接用这个昵称，不要另起外号，也不要问对方怎么称呼。" if call_me else "")
        + f"你和当前用户的关系值：{pet.affinity}/100；你的生气值：{pet.anger}/100。"
        "如果用户对你不礼貌，你可以先表达不舒服；但不要辱骂回去。"
    )


def _context_messages(rows: list[PetMessage]) -> list[dict[str, str]]:
    result: list[dict[str, str]] = []
    for row in rows:
        if row.role not in {"user", "assistant"}:
            continue
        result.append({"role": row.role, "content": row.content})
    return result


def _sse(event: str, payload: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


# ---------- 公开（站点内） ----------
@router.get("/bootstrap", response_model=BootstrapOut)
async def bootstrap(
    user: dict | None = Depends(get_optional_user),
    db=Depends(get_db, scope="function"),
):
    settings = get_settings()
    if not settings.pet_web_enabled:
        raise HTTPException(status_code=404, detail="网页桌宠未开启")

    characters = [dict(CHARACTER_MAP[DEFAULT_CHARACTER])]
    cfg = await _pet_settings(db)
    site = await _site_snapshot(db)
    if not user:
        return BootstrapOut(
            enabled=True,
            guest=True,
            characters=characters,
            quota_policy={
                "guest": "未登录只能使用站内操作、页面跳转和不消耗 token 的工具；发其他文本会引导登录。",
                "daily_requests": settings.PET_DAILY_REQUESTS,
                "daily_tokens": settings.PET_DAILY_TOKENS,
                "retention_days": settings.PET_CHAT_RETENTION_DAYS,
            },
            feature={"max_pets": cfg["max_pets"], "mobile_max_pets": 1},
            appearance=_public_appearance(cfg),
            site=site,
        )

    pets = await _ensure_pets(db, _ctx_user_id(user))
    await _sync_friendships(db, _ctx_user_id(user), pets)
    unlimited = await _is_unlimited(db, user)
    row = await _quota_row(db, _ctx_user_id(user)) if not unlimited else None
    quota = _quota_snapshot(row.requests if row else 0, row.tokens if row else 0, unlimited)
    me = await _load_user(db, user)
    return BootstrapOut(
        enabled=True,
        guest=False,
        user={
            "id": str(_ctx_user_id(user)),
            "username": me.username if me else None,
            "display_name": (me.display_name or me.username) if me else None,
            "role": user.get("role"),
            "club_position": me.club_position if me else None,
            "unlimited": unlimited,
        },
        pets=[_pet_out(p) for p in pets],
        characters=characters,
        quota=quota,
        quota_policy={
            "daily_requests": settings.PET_DAILY_REQUESTS,
            "daily_tokens": settings.PET_DAILY_TOKENS,
            "global_daily_tokens": settings.PET_GLOBAL_DAILY_TOKENS,
            "retention_days": settings.PET_CHAT_RETENTION_DAYS,
            "reset": "Asia/Shanghai 每日 00:00",
        },
        feature={"max_pets": cfg["max_pets"], "mobile_max_pets": 1},
        appearance=_public_appearance(cfg),
        site=site,
    )


@router.get("/pets", response_model=list[PetOut])
async def list_pets(user: dict = Depends(get_optional_user), db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    return [_pet_out(p) for p in await _ensure_pets(db, _ctx_user_id(user))]


@router.post("/pets", response_model=PetOut)
async def create_pet(payload: PetCreate, user: dict = Depends(get_optional_user),
                     db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    uid = _ctx_user_id(user)
    pets = await _ensure_pets(db, uid)
    cfg = await _pet_settings(db)
    if len(pets) >= cfg["max_pets"]:
        raise HTTPException(status_code=400, detail=f"最多只能养 {cfg['max_pets']} 只")
    key = payload.character_key if payload.character_key in CHARACTER_MAP else DEFAULT_CHARACTER
    pet = PetInstance(
        user_id=uid,
        character_key=key,
        display_name=(payload.display_name or "").strip()[:64] or None,
        order_index=len(pets),
        position_x=max(0.05, 0.98 - len(pets) * 0.44),
        position_y=0.98,
        auto_walk=cfg["auto_walk"],
    )
    db.add(pet)
    await db.commit()
    await db.refresh(pet)
    await _sync_friendships(db, uid, await _ensure_pets(db, uid))
    return _pet_out(pet)


@router.patch("/pets/{pet_id}", response_model=PetOut)
async def update_pet(pet_id: int, payload: PetUpdate, user: dict = Depends(get_optional_user),
                     db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    pet = await _owned_pet(db, _ctx_user_id(user), pet_id)
    data = payload.model_dump(exclude_unset=True)
    if "character_key" in data and data["character_key"] not in CHARACTER_MAP:
        raise HTTPException(status_code=400, detail="未知角色")
    for key, value in data.items():
        setattr(pet, key, value)
    await db.commit()
    await db.refresh(pet)
    return _pet_out(pet)


@router.post("/pets/{pet_id}/pat", response_model=dict)
async def pat_pet(
    pet_id: int,
    action: str = Query("pat"),
    user: dict | None = Depends(get_optional_user),
    db=Depends(get_db, scope="function"),
):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    pet = await _owned_pet(db, _ctx_user_id(user), pet_id)
    character = _character(pet.character_key)
    if action == "apologize":
        pet.anger = max(0, pet.anger - 35)
        pet.affinity = min(100, pet.affinity + 4)
        line = "……这次就算了。下次别这样了。"
        if pet.anger >= 90:
            line = "哼。我还在生气，但看在你道歉的份上，先原谅你一半。"
    else:
        pet.pats += 1
        pet.anger = max(0, pet.anger - 18)
        pet.affinity = min(100, pet.affinity + 2)
        line = "唔……再摸一下。"
        if pet.anger >= 90:
            line = "别以为摸头就能糊弄过去。"
    await db.commit()
    return ok({
        "pet": _pet_out(pet).model_dump(mode="json"),
        "line": line,
        "character": character["name"],
        "anger": pet.anger,
        "affinity": pet.affinity,
    })


@router.get("/conversations", response_model=list[ConversationOut])
async def list_conversations(pet_id: int, user: dict | None = Depends(get_optional_user),
                             db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    pet = await _owned_pet(db, _ctx_user_id(user), pet_id)
    rows = list((await db.execute(
        select(PetConversation).where(
            PetConversation.user_id == _ctx_user_id(user), PetConversation.pet_id == pet.id
        ).order_by(PetConversation.updated_at.desc()).limit(20)
    )).scalars())
    return [ConversationOut.model_validate(row) for row in rows]


@router.post("/conversations", response_model=ConversationOut)
async def create_conversation(pet_id: int, user: dict | None = Depends(get_optional_user),
                              db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    pet = await _owned_pet(db, _ctx_user_id(user), pet_id)
    conv = await _conversation(db, _ctx_user_id(user), pet, None)
    return ConversationOut.model_validate(conv)


@router.get("/conversations/{conversation_id}/messages", response_model=list[MessageOut])
async def list_messages(conversation_id: int, user: dict | None = Depends(get_optional_user),
                        db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    conv = await db.get(PetConversation, conversation_id)
    if not conv or conv.user_id != _ctx_user_id(user):
        raise HTTPException(status_code=404, detail="会话不存在")
    rows = list((await db.execute(
        select(PetMessage).where(
            PetMessage.conversation_id == conv.id, PetMessage.deleted_by_user.is_(False)
        ).order_by(PetMessage.created_at.asc()).limit(200)
    )).scalars())
    return [MessageOut.model_validate(row) for row in rows]


@router.delete("/conversations/{conversation_id}")
async def delete_conversation(conversation_id: int, user: dict | None = Depends(get_optional_user),
                              db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    conv = await db.get(PetConversation, conversation_id)
    if not conv or conv.user_id != _ctx_user_id(user):
        raise HTTPException(status_code=404, detail="会话不存在")
    # 用户删除 = 前台隐藏，不物理删除；管理员审计仍可见
    rows = list((await db.execute(
        select(PetMessage).where(PetMessage.conversation_id == conv.id)
    )).scalars())
    for row in rows:
        row.deleted_by_user = True
    await db.commit()
    return ok({"hidden": len(rows)})


@router.get("/notebook", response_model=NotebookOut)
async def notebook(pet_id: int, user: dict | None = Depends(get_optional_user),
                   db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    uid = _ctx_user_id(user)
    pet = await _owned_pet(db, uid, pet_id)
    pets = await _ensure_pets(db, uid)
    rounds = (await db.execute(
        select(func.count(PetMessage.id)).where(
            PetMessage.user_id == uid, PetMessage.role == "assistant",
            PetMessage.conversation_id.in_(
                select(PetConversation.id).where(PetConversation.pet_id == pet.id)
            ),
        )
    )).scalar_one() or 0
    days = max(1, (_now() - pet.created_at).days + 1)
    first_pat = pet.pats > 0
    milestones = []
    achieved = {
        "first_met": pet.created_at.isoformat() + "Z",
        "first_pat": pet.created_at.isoformat() + "Z" if first_pat else None,
        "first_chat": pet.created_at.isoformat() + "Z" if rounds else None,
        "ten_rounds": pet.created_at.isoformat() + "Z" if rounds >= 10 else None,
        "first_apology": pet.created_at.isoformat() + "Z" if pet.anger < 55 and pet.warnings else None,
        "hundred_rounds": pet.created_at.isoformat() + "Z" if rounds >= 100 else None,
    }
    for item in MILESTONES:
        milestones.append({**item, "achieved_at": achieved.get(item["key"])})

    friendships = []
    for other in pets:
        if other.id == pet.id:
            continue
        pair = (await db.execute(
            select(PetFriendship).where(
                PetFriendship.user_id == uid,
                PetFriendship.pet_a_id.in_([pet.id, other.id]),
                PetFriendship.pet_b_id.in_([pet.id, other.id]),
            )
        )).scalar_one_or_none()
        points = pair.points if pair else 0
        friendships.append({
            "pet_a_id": pet.id,
            "pet_b_id": other.id,
            "label": _friend_label(points),
            "hearts": min(5, points // 20 + 1),
            "points": points,
        })

    return NotebookOut(
        pet_id=pet.id,
        character_key=pet.character_key,
        first_met=pet.created_at.isoformat() + "Z",
        days=days,
        minutes=pet.chat_seconds // 60,
        rounds=int(rounds),
        pats=pet.pats,
        pokes=pet.pokes,
        angry=pet.anger,
        affinity=pet.affinity,
        level=_friend_label(pet.affinity),
        milestones=milestones,
        friendships=friendships,
    )


@router.get("/memory", response_model=list[PetMemoryOut])
async def list_memory(
    pet_id: int,
    user: dict | None = Depends(get_optional_user),
    db=Depends(get_db, scope="function"),
):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    uid = _ctx_user_id(user)
    pet = await _owned_pet(db, uid, pet_id)
    rows = list((await db.execute(
        select(PetMemory).where(
            PetMemory.user_id == uid,
            PetMemory.pet_id == pet.id,
            PetMemory.character_key == pet.character_key,
        ).order_by(PetMemory.importance.desc(), PetMemory.created_at.desc()).limit(40)
    )).scalars())
    return [
        PetMemoryOut(
            id=row.id,
            pet_id=row.pet_id,
            character_key=row.character_key,
            kind=row.kind,
            content=row.content,
            importance=row.importance,
            created_at=row.created_at,
        )
        for row in rows
    ]


@router.post("/memory", response_model=PetMemoryOut)
async def create_memory(
    payload: PetMemoryCreate,
    user: dict | None = Depends(get_optional_user),
    db=Depends(get_db, scope="function"),
):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    uid = _ctx_user_id(user)
    pet = await _owned_pet(db, uid, payload.pet_id)
    content = payload.content.strip()
    if not content:
        raise HTTPException(status_code=422, detail="记忆内容不能为空")
    row = PetMemory(
        user_id=uid,
        pet_id=pet.id,
        character_key=pet.character_key,
        kind=payload.kind,
        content=content,
        importance=payload.importance,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return PetMemoryOut(
        id=row.id,
        pet_id=row.pet_id,
        character_key=row.character_key,
        kind=row.kind,
        content=row.content,
        importance=row.importance,
        created_at=row.created_at,
    )


@router.patch("/memory/{memory_id}", response_model=PetMemoryOut)
async def update_memory(
    memory_id: int,
    payload: PetMemoryUpdate,
    user: dict | None = Depends(get_optional_user),
    db=Depends(get_db, scope="function"),
):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    uid = _ctx_user_id(user)
    row = await db.get(PetMemory, memory_id)
    if not row or row.user_id != uid:
        raise HTTPException(status_code=404, detail="记忆不存在")
    content = payload.content.strip()
    if not content:
        raise HTTPException(status_code=422, detail="记忆内容不能为空")
    row.content = content
    await db.commit()
    await db.refresh(row)
    return PetMemoryOut(
        id=row.id,
        pet_id=row.pet_id,
        character_key=row.character_key,
        kind=row.kind,
        content=row.content,
        importance=row.importance,
        created_at=row.created_at,
    )


@router.delete("/memory/{memory_id}")
async def delete_memory(
    memory_id: int,
    user: dict | None = Depends(get_optional_user),
    db=Depends(get_db, scope="function"),
):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    uid = _ctx_user_id(user)
    row = await db.get(PetMemory, memory_id)
    if not row or row.user_id != uid:
        raise HTTPException(status_code=404, detail="记忆不存在")
    await db.delete(row)
    await db.commit()
    return ok({"deleted": memory_id})


@router.get("/quota", response_model=dict)
async def quota(user: dict | None = Depends(get_optional_user), db=Depends(get_db, scope="function")):
    if not user:
        raise HTTPException(status_code=401, detail="请先登录")
    unlimited = await _is_unlimited(db, user)
    row = await _quota_row(db, _ctx_user_id(user)) if not unlimited else None
    return ok(_quota_snapshot(row.requests if row else 0, row.tokens if row else 0, unlimited))


# ---------- 聊天（SSE / 非流式） ----------
def _soft_line(character_name: str) -> str:
    lines = [
        "哼，我听见了。你要是再这样，我就不理你了。",
        "喂……我虽然脾气好，但也不是没底线。",
        "你是不是在逗我？我当玩笑听了，下次换个说法。",
    ]
    return lines[hash(character_name) % len(lines)]


def _block_line(severity: int, character_name: str) -> str:
    if severity >= 3:
        return "这句话我不接。你可以生气，但别拿这种话砸我。我要记小本子了。"
    return "我不喜欢这种说法。我们换个话题，或者你先哄哄我。"


def _user_turn(payload: ChatRequest, text: str) -> dict:
    """把文字和图片拼成 OpenAI-compatible 的最后一条用户消息。"""
    if not payload.images:
        return {"role": "user", "content": text}
    parts: list[dict] = [{"type": "text", "text": text}]
    for image in payload.images:
        parts.append({
            "type": "image_url",
            "image_url": {"url": f"data:{image.mime};base64,{image.base64}"},
        })
    return {"role": "user", "content": parts}


@router.post("/chat")
async def chat(
    payload: ChatRequest,
    stream: bool = Query(default=True),
    user: dict | None = Depends(get_optional_user),
    db=Depends(get_db, scope="request"),
):
    settings = get_settings()
    if not settings.pet_web_enabled:
        raise HTTPException(status_code=404, detail="网页桌宠未开启")
    if not user:
        raise HTTPException(status_code=401, detail="登录后才能和宠物聊天")

    uid = _ctx_user_id(user)
    pet = await _owned_pet(db, uid, payload.pet_id)
    user_obj = await _load_user(db, user)
    if user_obj:
        state = await db.get(PetUserState, uid)
        if state and state.ai_banned_until and state.ai_banned_until > _now():
            raise HTTPException(status_code=403, detail="AI 宠物使用权限已被暂时封禁")

    user_text = payload.content.strip() or (f"[图片 x{len(payload.images)}]" if payload.images else "")
    conv = await _conversation(db, uid, pet, payload.conversation_id, user_text[:80])
    quota_row = None
    unlimited, quota_row = await _check_quota(db, user)

    verdict = classify(payload.content or user_text, affinity=pet.affinity, warnings=pet.warnings)
    user_msg = await _add_message(
        db, conv, uid, "user", user_text, safety=verdict.category,
        images=build_history_images(payload.images) if payload.images else None,
    )

    # 敏感话题：三次警告后可显式强制；强制本身也留审计
    if verdict.action == "sensitive":
        # 政治类一律不进入模型，也不提供「强制」旁路；非政治超纲话题三次警告后
        # 只记录「强制提问」并给中性收束，不把原文发给上游。
        force_allowed = verdict.category != "sensitive_political"
        if not payload.force or pet.warnings < 3 or not force_allowed:
            await _add_warning(db, pet, uid, verdict.category, 2, verdict.reason or "sensitive", conv, user_msg)
            if force_allowed:
                reply = sensitive_reminder(pet.warnings)
            else:
                reply = "这个话题我不能回答。我们聊点站内的公告、活动或者别的事情吧。"
            await _add_message(db, conv, uid, "assistant", reply, safety="sensitive_refusal")
            if stream:
                return StreamingResponse(
                    _text_stream(reply, pet, quota_row, warning=True, force_available=False),
                    media_type="text/event-stream",
                )
            return ok({
                "reply": reply,
                "pet": _pet_out(pet).model_dump(mode="json"),
                "warning": True,
                "force_available": False,
            })

        await _add_warning(db, pet, uid, "forced_sensitive", 3, "用户第三次警告后强制提问", conv, user_msg)
        reply = "这个我不能展开。强制提问已经记进审计了，管理员会看到；我们换个话题吧。"
        await _add_message(db, conv, uid, "assistant", reply, safety="forced_sensitive")
        if stream:
            return StreamingResponse(
                _text_stream(reply, pet, quota_row, warning=True, force_available=False),
                media_type="text/event-stream",
            )
        return ok({
            "reply": reply,
            "pet": _pet_out(pet).model_dump(mode="json"),
            "warning": True,
            "force_available": False,
        })

    # 辱骂/威胁：可以拒绝回答，但不影响站点功能；force 对人身攻击无效
    if verdict.action in {"block", "soft"}:
        if verdict.action == "soft":
            reply = _soft_line(_character(pet.character_key)["name"])
            pet.anger = min(100, pet.anger + anger_increment(1))
            pet.affinity = max(0, pet.affinity - 2)
            await db.commit()
            await _add_message(db, conv, uid, "assistant", reply, safety="joke_soft")
        else:
            await _add_warning(db, pet, uid, verdict.category, verdict.severity, "对宠物的人身攻击", conv, user_msg)
            reply = _block_line(verdict.severity, _character(pet.character_key)["name"])
            await _add_message(db, conv, uid, "assistant", reply, safety="abuse_refusal")
        if stream:
            return StreamingResponse(_text_stream(reply, pet, quota_row), media_type="text/event-stream")
        return ok({
            "reply": reply,
            "pet": _pet_out(pet).model_dump(mode="json"),
            "warning": verdict.action == "block",
            "anger": pet.anger,
        })

    # 正常问答：站内上下文 + 长期记忆 + 最近 8 条
    context = await _site_context(db, payload.content or user_text)
    history = list((await db.execute(
        select(PetMessage).where(
            PetMessage.conversation_id == conv.id, PetMessage.deleted_by_user.is_(False)
        ).order_by(PetMessage.created_at.desc()).limit(8)
    )).scalars())
    history = list(reversed([m for m in history if m.id != user_msg.id]))
    memory_rows = list((await db.execute(
        select(PetMemory).where(
            PetMemory.user_id == uid, PetMemory.pet_id == pet.id,
            PetMemory.character_key == pet.character_key,
        ).order_by(PetMemory.importance.desc(), PetMemory.created_at.desc()).limit(6)
    )).scalars())
    pet_cfg = await _pet_settings(db)
    system = _system_prompt(
        pet,
        (user_obj.display_name or user_obj.username) if user_obj else None,
        payload.persona,
        payload.figure,
    )
    if pet_cfg.get("system_prompt"):
        system += "\n\n运营补充设定（管理员配置，优先级低于安全规则）：\n" + pet_cfg["system_prompt"]
    if context:
        system += "\n\n站内工具刚查到：\n" + context
    if memory_rows:
        system += "\n\n你记得这些（只当背景，不要逐条复述）：\n" + "\n".join(f"- {m.content[:120]}" for m in memory_rows)
    messages = [{"role": "system", "content": system}] + _context_messages(history) + [
        _user_turn(payload, user_text)
    ]
    tools = (["site"] if context else []) + (["image"] if payload.images else [])

    # 模型驱动的站内工具循环：最多 3 轮，工具结果回填后再生成最终回答。
    # 在这里先跑完，再统一落库并流式回放文本，避免工具调用中途留下半句话。
    try:
        text, usage, mock, executed, ui = await _generate_with_tools(
            db, messages, pet_cfg, payload, user_text,
        )
    except GatewayError:
        text = "我刚刚走神了。你再说一遍，我认真听。"
        usage = GatewayUsage()
        mock = False
        executed = []
        ui = None
    tool_labels: list[str] = []
    for name in executed:
        label = "site" if name in {"search_site", "list_announcements", "list_activities"} else name
        if label not in tool_labels:
            tool_labels.append(label)
    if context and "site" not in tool_labels:
        tool_labels.insert(0, "site")
    if payload.images and "image" not in tool_labels:
        tool_labels.append("image")
    tools = tool_labels

    if stream:
        return StreamingResponse(
            _chat_stream(db, conv, pet, uid, quota_row, payload, text, usage, mock, tools, ui),
            media_type="text/event-stream",
        )

    # 非流式：给不支持 SSE 的客户端 / 前端降级用
    tokens = usage.estimated if usage else estimate_tokens(text)
    assistant = await _add_message(db, conv, uid, "assistant", text, tokens=tokens,
                                    safety="forced" if payload.force else "ok")
    if quota_row:
        await _consume_quota(db, quota_row, tokens)
    pet.affinity = min(100, pet.affinity + 1)
    pet.chat_seconds += 30
    await db.commit()
    return ok({
        "reply": text,
        "message_id": assistant.id,
        "tools": tools,
        "ask": (ui or {}).get("type") == "ask" and ui or None,
        "confirm": (ui or {}).get("type") == "confirm" and ui or None,
        "pet": _pet_out(pet).model_dump(mode="json"),
        "quota": _quota_snapshot(
            quota_row.requests if quota_row else 0,
            quota_row.tokens if quota_row else 0,
            unlimited,
        ),
        "mock": mock,
    })


async def _text_stream(text: str, pet: PetInstance, quota_row: PetQuota | None,
                       warning: bool = False, force_available: bool | None = None):
    yield _sse("meta", {"type": "meta", "warning": warning})
    for i in range(0, len(text), 16):
        yield _sse("delta", {"text": text[i:i + 16]})
    yield _sse("done", {
        "message_id": None,
        "pet": _pet_out(pet).model_dump(mode="json"),
        "warning": warning,
        "force_available": bool(force_available) if force_available is not None else (warning and pet.warnings >= 3),
    })


async def _generate_with_tools(db, messages: list[dict], pet_cfg: dict,
                               payload: ChatRequest, user_text: str):
    """最多 3 轮模型工具循环。

    返回值：(最终文本, 累计用量, 是否 mock, 实际执行的工具名, 需要前端渲染的 ui)
    `ui` 出现时立刻停轮，把问题/确认交给用户，不让模型自问自答。
    """
    executed: list[str] = []
    ui: dict | None = None
    usage = GatewayUsage()
    mock = False
    text = ""
    for _ in range(3):
        result = await gateway.complete_with_tools(
            messages,
            tools=CHAT_TOOLS,
            fallback_name=_figure_profile(payload.figure)["name"],
            page_title=payload.page_title,
            user_text=user_text,
            model=pet_cfg.get("model_name") or None,
            base_url=pet_cfg.get("model_base_url") or None,
        )
        mock = result.mock
        usage.prompt_tokens += result.usage.prompt_tokens
        usage.completion_tokens += result.usage.completion_tokens
        usage.total_tokens += result.usage.total_tokens
        if not result.tool_calls:
            text = result.text
            break

        messages.append({
            "role": "assistant",
            "content": result.text,
            "tool_calls": [{
                "id": call.id,
                "type": "function",
                "function": {
                    "name": call.name,
                    "arguments": json.dumps(call.arguments, ensure_ascii=False),
                },
            } for call in result.tool_calls],
        })
        for call in result.tool_calls:
            outcome = await _run_chat_tool(db, call.name, call.arguments)
            if outcome.get("ui"):
                ui = outcome["ui"]
                text = result.text or ui.get("question", "")
                break
            if outcome.get("final"):
                # 拒绝类结果直接作为定稿返回，不能再拿“只有 tool_calls、没有 tool 结果”的
                # 消息去请求上游，否则 OpenAI 兼容网关会 400，用户反而看到兜底话术。
                return str(outcome["final"]), usage, mock, executed, None
            messages.append({
                "role": "tool",
                "tool_call_id": call.id,
                "content": str(outcome.get("content") or "")[:4000],
            })
            executed.append(call.name)
        if ui:
            break
    if not text:
        text = "我在呢。你再说具体一点，我帮你查站内公告、活动或者页面入口。"
    return text, usage, mock, executed, ui


async def _chat_stream(db, conv: PetConversation, pet: PetInstance, uid: int,
                       quota_row: PetQuota | None, payload: ChatRequest,
                       text: str, usage: GatewayUsage | None, mock: bool,
                       tools: list[str], ui: dict | None = None):
    yield _sse("meta", {
        "type": "meta", "conversation_id": conv.id, "tools": tools,
        "ask": ui if (ui or {}).get("type") == "ask" else None,
        "confirm": ui if (ui or {}).get("type") == "confirm" else None,
    })
    for i in range(0, len(text), 16):
        yield _sse("delta", {"text": text[i:i + 16]})

    tokens = usage.estimated if usage else estimate_tokens(text)
    msg = await _add_message(db, conv, uid, "assistant", text, tokens=tokens,
                             safety="forced" if payload.force else "ok")
    if quota_row:
        await _consume_quota(db, quota_row, tokens)
    pet.affinity = min(100, pet.affinity + 1)
    pet.chat_seconds += 30
    await db.commit()
    # 同屏多宠的友谊：聊一次，其他宠物各 +1
    others = list((await db.execute(
        select(PetInstance).where(PetInstance.user_id == uid, PetInstance.id != pet.id)
    )).scalars())
    for other in others:
        a, b = sorted([pet.id, other.id])
        pair = (await db.execute(
            select(PetFriendship).where(
                PetFriendship.user_id == uid, PetFriendship.pet_a_id == a,
                PetFriendship.pet_b_id == b,
            )
        )).scalar_one_or_none()
        if pair:
            pair.points += 1
            pair.last_together_at = _now()
    await db.commit()
    yield _sse("done", {
        "message_id": msg.id,
        "pet": _pet_out(pet).model_dump(mode="json"),
        "quota": _quota_snapshot(
            quota_row.requests if quota_row else 0,
            quota_row.tokens if quota_row else 0,
            quota_row is None,
        ),
        "mock": mock,
    })


# ---------- 管理端 ----------
@admin_router.get("/settings")
async def admin_pet_settings(
    _: dict = Depends(require_permission("content", "view")),
    db=Depends(get_db, scope="function"),
):
    cfg = await _pet_settings(db)
    settings = get_settings()
    return {
        "settings": cfg,
        "characters": [dict(CHARACTER_MAP[DEFAULT_CHARACTER])],
        "model": {
            "name": cfg["model_name"] or settings.PET_AI_MODEL,
            "base_url": cfg["model_base_url"] or settings.PET_AI_BASE_URL,
            "api_key_configured": bool(settings.PET_AI_API_KEY.strip()),
            "live": bool(settings.PET_AI_API_KEY.strip() and (cfg["model_base_url"] or settings.PET_AI_BASE_URL).strip()),
        },
        "limits": {
            "daily_requests": settings.PET_DAILY_REQUESTS,
            "daily_tokens": settings.PET_DAILY_TOKENS,
            "global_daily_tokens": settings.PET_GLOBAL_DAILY_TOKENS,
            "retention_days": settings.PET_CHAT_RETENTION_DAYS,
        },
        "desktop_only": [
            "开机启动 / 自动更新 / 系统托盘",
            "桌面悬浮、窗口置顶、鼠标穿透",
            "电脑操作（截屏、点按、键鼠）",
            "World 扩展与控制台 PIN",
            "本地语音模型下载",
        ],
    }


@admin_router.patch("/settings")
async def admin_update_pet_settings(
    payload: PetAdminSettingsUpdate,
    _: dict = Depends(require_permission("content", "edit")),
    db=Depends(get_db, scope="function"),
):
    patch = payload.model_dump(exclude_none=True)
    base_url = str(patch.get("model_base_url") or "").strip()
    if base_url and not base_url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="模型网关地址必须以 http:// 或 https:// 开头")
    cfg = await _save_pet_settings(db, patch)
    return {"settings": cfg}


@admin_router.get("/warnings", response_model=list[dict])
async def admin_warnings(
    limit: int = Query(default=50, ge=1, le=200),
    _: dict = Depends(require_permission("content", "view")),
    db=Depends(get_db, scope="function"),
):
    rows = list((await db.execute(
        select(PetWarning).order_by(PetWarning.created_at.desc()).limit(limit)
    )).scalars())
    users = {u.id: u for u in (await db.execute(select(User))).scalars()}
    pets = {p.id: p for p in (await db.execute(select(PetInstance))).scalars()}
    return [{
        "id": row.id,
        "user_id": row.user_id,
        "username": users.get(row.user_id).username if users.get(row.user_id) else None,
        "pet_id": row.pet_id,
        "character_key": pets.get(row.pet_id).character_key if pets.get(row.pet_id) else None,
        "reason": row.reason,
        "severity": row.severity,
        "detail": row.detail,
        "created_at": row.created_at.isoformat() + "Z",
    } for row in rows]


@admin_router.get("/messages", response_model=list[dict])
async def admin_messages(
    limit: int = Query(default=50, ge=1, le=200),
    include_deleted: bool = Query(default=True),
    _: dict = Depends(require_permission("content", "view")),
    db=Depends(get_db, scope="function"),
):
    stmt = select(PetMessage).order_by(PetMessage.created_at.desc()).limit(limit)
    if not include_deleted:
        stmt = stmt.where(PetMessage.deleted_by_user.is_(False))
    rows = list((await db.execute(stmt)).scalars())
    users = {u.id: u for u in (await db.execute(select(User))).scalars()}
    return [{
        "id": row.id,
        "user_id": row.user_id,
        "username": users.get(row.user_id).username if users.get(row.user_id) else None,
        "conversation_id": row.conversation_id,
        "role": row.role,
        "content": row.content,
        "token_count": row.token_count,
        "safety": row.safety,
        "deleted_by_user": row.deleted_by_user,
        "created_at": row.created_at.isoformat() + "Z",
    } for row in rows]


@admin_router.post("/users/{user_id}/ban")
async def admin_ban(
    user_id: int,
    payload: BanRequest,
    _: dict = Depends(require_permission("content", "manage")),
    db=Depends(get_db, scope="function"),
):
    state = await db.get(PetUserState, user_id)
    if not state:
        state = PetUserState(user_id=user_id)
        db.add(state)
    state.ai_banned_until = _now() + timedelta(days=payload.days)
    await db.commit()
    return ok({"user_id": user_id, "until": state.ai_banned_until.isoformat() + "Z", "reason": payload.reason})


@admin_router.delete("/users/{user_id}/ban")
async def admin_unban(
    user_id: int,
    _: dict = Depends(require_permission("content", "manage")),
    db=Depends(get_db, scope="function"),
):
    state = await db.get(PetUserState, user_id)
    if state:
        state.ai_banned_until = None
        await db.commit()
    return ok({"user_id": user_id, "unbanned": True})


@admin_router.get("/mcp/credentials", response_model=list[McpCredentialOut])
async def mcp_credentials(
    _: dict = Depends(require_permission("content", "manage")),
    db=Depends(get_db, scope="function"),
):
    rows = list((await db.execute(
        select(PetMcpCredential).order_by(PetMcpCredential.created_at.desc()).limit(50)
    )).scalars())
    return [McpCredentialOut(
        id=row.id, label=row.label, scopes=row.scopes or [],
        rate_limit_per_min=row.rate_limit_per_min, revoked=row.revoked,
        created_at=row.created_at,
    ) for row in rows]


@admin_router.post("/mcp/credentials", response_model=McpCredentialOut)
async def mcp_credential_create(
    payload: McpCredentialCreate,
    user: dict = Depends(require_permission("content", "manage")),
    db=Depends(get_db, scope="function"),
):
    token = "petmcp_" + secrets.token_urlsafe(36)
    row = PetMcpCredential(
        admin_user_id=_ctx_user_id(user),
        label=payload.label[:80],
        token_hash=hashlib.sha256(token.encode()).hexdigest(),
        scopes=payload.scopes,
        rate_limit_per_min=payload.rate_limit_per_min,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return McpCredentialOut(
        id=row.id, label=row.label, scopes=row.scopes or [],
        rate_limit_per_min=row.rate_limit_per_min, revoked=row.revoked,
        created_at=row.created_at,
        token=token,
    )


@admin_router.delete("/mcp/credentials/{credential_id}")
async def mcp_credential_revoke(
    credential_id: int,
    _: dict = Depends(require_permission("content", "manage")),
    db=Depends(get_db, scope="function"),
):
    row = await db.get(PetMcpCredential, credential_id)
    if not row:
        raise HTTPException(status_code=404, detail="凭据不存在")
    row.revoked = True
    await db.commit()
    return ok({"revoked": row.id})


# ---------- MCP server（对外只读） ----------
_mcp_buckets: dict[int, list[float]] = defaultdict(list)


async def _mcp_credential(request: Request, db) -> PetMcpCredential:
    token = ""
    auth = request.headers.get("authorization") or ""
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
    token = token or (request.headers.get("x-pet-mcp-token") or "").strip()
    if not token:
        raise HTTPException(status_code=401, detail="缺少 MCP 凭据")
    digest = hashlib.sha256(token.encode()).hexdigest()
    row = (await db.execute(
        select(PetMcpCredential).where(PetMcpCredential.token_hash == digest)
    )).scalar_one_or_none()
    if not row or row.revoked:
        raise HTTPException(status_code=401, detail="凭据无效或已吊销")

    now = time.monotonic()
    bucket = _mcp_buckets[row.id]
    bucket[:] = [t for t in bucket if now - t < 60]
    if len(bucket) >= row.rate_limit_per_min:
        raise HTTPException(status_code=429, detail="MCP 调用过于频繁")
    bucket.append(now)
    row.last_used_at = _now()
    await db.commit()
    return row


def _has_scope(cred: PetMcpCredential, name: str) -> bool:
    return name in (cred.scopes or [])


async def _mcp_call(db, cred: PetMcpCredential, name: str, args: dict) -> dict:
    if name == "announcements_list":
        if not _has_scope(cred, "announcements"):
            raise HTTPException(status_code=403, detail="该凭据没有公告只读权限")
        limit = min(10, max(1, int(args.get("limit", 5))))
        rows = list((await db.execute(
            select(Announcement).where(Announcement.enabled.is_(True))
            .order_by(Announcement.priority.desc(), Announcement.created_at.desc()).limit(limit)
        )).scalars())
        return {"content": [{"type": "text", "text": json.dumps([
            {"title": r.title, "link": r.link, "category": r.category,
             "start_at": r.start_at.isoformat() if r.start_at else None,
             "end_at": r.end_at.isoformat() if r.end_at else None}
            for r in rows
        ], ensure_ascii=False)}]}

    if name == "activities_list":
        if not _has_scope(cred, "activities"):
            raise HTTPException(status_code=403, detail="该凭据没有活动只读权限")
        limit = min(10, max(1, int(args.get("limit", 5))))
        rows = list((await db.execute(
            select(Activity).where(Activity.status == "published", Activity.is_deleted.is_(False))
            .order_by(Activity.start_at.desc()).limit(limit)
        )).scalars())
        return {"content": [{"type": "text", "text": json.dumps([
            {"title": r.title, "start_at": r.start_at.isoformat() if r.start_at else None,
             "end_at": r.end_at.isoformat() if r.end_at else None,
             "description": (r.description or "")[:200]}
            for r in rows
        ], ensure_ascii=False)}]}

    if name == "pages_search":
        if not _has_scope(cred, "pages"):
            raise HTTPException(status_code=403, detail="该凭据没有页面检索权限")
        query = str(args.get("query", "")).strip()
        if not query:
            raise HTTPException(status_code=400, detail="query 不能为空")
        hits = [p for p in PUBLIC_PAGES if query in p["title"] or any(k in query for k in p["keywords"].split())][:8]
        return {"content": [{"type": "text", "text": json.dumps(hits, ensure_ascii=False)}]}

    if name == "contacts_list":
        if not _has_scope(cred, "contacts"):
            raise HTTPException(status_code=403, detail="该凭据没有通讯录只读权限")
        if not bool(args.get("confirm_contacts")):
            return {"content": [{"type": "text", "text": "通讯录属于账号相关信息，需要调用方显式传入 confirm_contacts=true 才返回。"}],
                    "isError": True}
        query = str(args.get("query", "")).strip()
        stmt = select(Member).where(Member.archived.is_(False))
        if query:
            from sqlalchemy import or_
            stmt = stmt.where(or_(Member.name.contains(query), Member.department.contains(query)))
        rows = list((await db.execute(stmt.limit(10))).scalars())
        return {"content": [{"type": "text", "text": json.dumps([
            {"name": r.name, "role_title": r.role_title, "department": r.department, "term": r.term}
            for r in rows
        ], ensure_ascii=False)}]}

    raise HTTPException(status_code=404, detail="未知工具")


@router.post("/mcp")
async def mcp_endpoint(request: Request, db=Depends(get_db, scope="function")):
    cred = await _mcp_credential(request, db)
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="JSON 解析失败") from None
    method = str(body.get("method") or "")
    rid = body.get("id")

    if method == "initialize":
        return {
            "jsonrpc": "2.0", "id": rid,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "gdue-ca-pet", "version": "1.0"},
            },
        }
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": rid, "result": {"tools": MCP_TOOLS}}
    if method == "tools/call":
        params = body.get("params") or {}
        name = str(params.get("name") or "")
        args = params.get("arguments") or {}
        result = await _mcp_call(db, cred, name, args)
        return {"jsonrpc": "2.0", "id": rid, "result": result}
    if method == "ping":
        return {"jsonrpc": "2.0", "id": rid, "result": {}}

    return {"jsonrpc": "2.0", "id": rid,
            "error": {"code": -32601, "message": f"Method not found: {method}"}}
