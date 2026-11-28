"""友链 Pydantic 模型（列表/创建/更新）。

字段约束与前台展示契约：
- category: campus（校内部门/组织）| community（技术社区/开源伙伴）
- accent: 0-4，仅作为字块渐变配色索引，不承载语义
- logo_url 可选；为空时前台回退为名称首字字块
"""
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import PlainText, SafeUrl, UTCDatetime

FriendCategoryLiteral = Literal["campus", "community"]


class FriendLinkBase(BaseModel):
    name_zh: PlainText = Field(min_length=1, max_length=64)
    name_en: PlainText = Field(min_length=1, max_length=64)
    description_zh: PlainText = Field(default="", max_length=300)
    description_en: PlainText = Field(default="", max_length=300)
    url: SafeUrl = Field(min_length=1, max_length=512)
    logo_url: SafeUrl | None = Field(default=None, max_length=512)
    category: FriendCategoryLiteral = "campus"
    tag: PlainText = Field(default="", max_length=16)
    accent: int = Field(default=0, ge=0, le=4)
    sort_order: int = Field(default=0, ge=0, le=9999)
    enabled: bool = True


class FriendLinkCreate(FriendLinkBase):
    pass


class FriendLinkUpdate(BaseModel):
    name_zh: PlainText | None = Field(default=None, min_length=1, max_length=64)
    name_en: PlainText | None = Field(default=None, min_length=1, max_length=64)
    description_zh: PlainText | None = Field(default=None, max_length=300)
    description_en: PlainText | None = Field(default=None, max_length=300)
    url: SafeUrl | None = Field(default=None, min_length=1, max_length=512)
    logo_url: SafeUrl | None = Field(default=None, max_length=512)
    category: FriendCategoryLiteral | None = None
    tag: PlainText | None = Field(default=None, max_length=16)
    accent: int | None = Field(default=None, ge=0, le=4)
    sort_order: int | None = Field(default=None, ge=0, le=9999)
    enabled: bool | None = None


class FriendLinkOut(FriendLinkBase):
    id: int
    created_at: UTCDatetime
    updated_at: UTCDatetime

    model_config = {"from_attributes": True}
