"""网页 AI 桌宠 Pydantic 模型。"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.common import UTCDatetime


class PetCharacterOut(BaseModel):
    key: str
    name: str
    model: str
    accent: str
    avatar: str
    tagline: str


class PetOut(BaseModel):
    id: int
    character_key: str
    display_name: str | None = None
    position_x: float
    position_y: float
    order_index: int
    auto_walk: bool
    collapsed: bool
    hidden: bool
    anger: int
    affinity: int
    warnings: int
    created_at: UTCDatetime | None = None


class PetCreate(BaseModel):
    character_key: str = Field(default="big-fish", max_length=32)
    display_name: str | None = Field(default=None, max_length=64)


class PetUpdate(BaseModel):
    character_key: str | None = Field(default=None, max_length=32)
    display_name: str | None = Field(default=None, max_length=64)
    position_x: float | None = Field(default=None, ge=0, le=1)
    position_y: float | None = Field(default=None, ge=0, le=1)
    order_index: int | None = Field(default=None, ge=0, le=2)
    auto_walk: bool | None = None
    collapsed: bool | None = None
    hidden: bool | None = None
    anger: int | None = Field(default=None, ge=0, le=100)


class ConversationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    pet_id: int
    character_key: str
    title: str
    created_at: UTCDatetime | None = None
    updated_at: UTCDatetime | None = None


class PetMessageImageOut(BaseModel):
    name: str = "image"
    mime: str = "image/jpeg"
    base64: str
    width: int = 0
    height: int = 0


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    role: Literal["user", "assistant", "system"]
    content: str
    images: list[PetMessageImageOut] | None = None
    token_count: int = 0
    safety: str = "ok"
    deleted_by_user: bool = False
    created_at: UTCDatetime | None = None


class PetImageIn(BaseModel):
    """对话卡里的一张图片；前端已缩到长边 2048，base64 不含 data URL 前缀。"""

    name: str = Field(default="image", max_length=120)
    mime: Literal["image/jpeg", "image/png", "image/webp", "image/gif"]
    base64: str = Field(min_length=1, max_length=9_000_000)
    width: int = Field(default=0, ge=0, le=4096)
    height: int = Field(default=0, ge=0, le=4096)


class ChatRequest(BaseModel):
    pet_id: int
    conversation_id: int | None = None
    content: str = Field(default="", max_length=4000)
    images: list[PetImageIn] = Field(default_factory=list, max_length=8)
    force: bool = False
    confirm_contacts: bool = False
    pathname: str | None = Field(default=None, max_length=512)
    page_title: str | None = Field(default=None, max_length=200)
    persona: str | None = Field(default=None, max_length=16)
    figure: Literal["big-fish", "claude"] | None = None

    @model_validator(mode="after")
    def _has_content(self):
        if not self.content.strip() and not self.images:
            raise ValueError("content or images required")
        return self


class PatOut(BaseModel):
    pet: PetOut
    line: str
    anger: int
    affinity: int


class NotebookMilestoneOut(BaseModel):
    key: str
    label: str
    achieved_at: str | None = None


class FriendshipOut(BaseModel):
    pet_a_id: int
    pet_b_id: int
    label: str
    hearts: int
    points: int


class NotebookOut(BaseModel):
    pet_id: int
    character_key: str
    first_met: str | None = None
    days: int = 0
    minutes: int = 0
    rounds: int = 0
    pats: int = 0
    pokes: int = 0
    angry: int = 0
    affinity: int = 0
    level: str = "刚见面"
    milestones: list[NotebookMilestoneOut] = Field(default_factory=list)
    friendships: list[FriendshipOut] = Field(default_factory=list)


class PetMemoryOut(BaseModel):
    id: int
    pet_id: int
    character_key: str
    kind: str
    content: str
    importance: int
    created_at: UTCDatetime | None = None


class PetMemoryCreate(BaseModel):
    pet_id: int
    content: str = Field(min_length=1, max_length=500)
    kind: Literal["summary", "favorite", "auto"] = "favorite"
    importance: int = Field(default=3, ge=1, le=5)


class PetMemoryUpdate(BaseModel):
    content: str = Field(min_length=1, max_length=500)


class QuotaOut(BaseModel):
    unlimited: bool
    requests_used: int
    requests_limit: int
    tokens_used: int
    tokens_limit: int
    reset_at: str


class BootstrapOut(BaseModel):
    enabled: bool
    guest: bool
    user: dict | None = None
    pets: list[PetOut] = Field(default_factory=list)
    characters: list[PetCharacterOut] = Field(default_factory=list)
    quota: QuotaOut | None = None
    quota_policy: dict = Field(default_factory=dict)
    feature: dict = Field(default_factory=dict)
    appearance: dict = Field(default_factory=dict)
    site: dict = Field(default_factory=dict)


class WarningOut(BaseModel):
    id: int
    user_id: int
    username: str | None = None
    pet_id: int
    character_key: str | None = None
    reason: str
    severity: int
    detail: str = ""
    created_at: UTCDatetime | None = None


class PetAdminMessageOut(MessageOut):
    username: str | None = None
    character_key: str | None = None
    pet_id: int


class BanRequest(BaseModel):
    days: int = Field(default=7, ge=1, le=3650)
    reason: str = Field(default="", max_length=200)


class PetAdminSettingsUpdate(BaseModel):
    roam: Literal["calm", "free", "off"] | None = None
    scale: float | None = Field(default=None, ge=0.35, le=1.0)
    auto_walk: bool | None = None
    figure_options: list[str] | None = None
    default_figure: str | None = None
    outfit_options: list[str] | None = None
    scheme_options: list[str] | None = None
    default_scheme: str | None = None
    default_outfits: dict[str, str] | None = None
    system_prompt: str | None = Field(default=None, max_length=2000)
    max_pets: int | None = Field(default=None, ge=1, le=3)
    model_name: str | None = Field(default=None, max_length=120)
    model_base_url: str | None = Field(default=None, max_length=300)


class McpCredentialCreate(BaseModel):
    label: str = Field(default="", max_length=80)
    rate_limit_per_min: int = Field(default=60, ge=1, le=600)
    scopes: list[str] = Field(default_factory=lambda: ["announcements", "activities", "pages", "contacts"])


class McpCredentialOut(BaseModel):
    id: int
    label: str
    scopes: list[str]
    rate_limit_per_min: int
    revoked: bool
    created_at: UTCDatetime | None = None
    token: str | None = None
