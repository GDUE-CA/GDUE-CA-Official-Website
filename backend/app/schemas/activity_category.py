"""活动分类标签 Pydantic 模型。

slug 是活动 category 字段的稳定键；展示名中英双语，后台可增删改与启停。
"""
from pydantic import BaseModel, Field

from app.schemas.common import PlainText, UTCDatetime

SLUG_PATTERN = r"^[a-z0-9][a-z0-9-]{0,63}$"


class ActivityCategoryBase(BaseModel):
    slug: str = Field(min_length=1, max_length=64, pattern=SLUG_PATTERN)
    name_zh: PlainText = Field(min_length=1, max_length=64)
    name_en: PlainText = Field(min_length=1, max_length=64)
    sort_order: int = Field(default=0, ge=0, le=9999)
    enabled: bool = True


class ActivityCategoryCreate(ActivityCategoryBase):
    pass


class ActivityCategoryUpdate(BaseModel):
    slug: str | None = Field(default=None, min_length=1, max_length=64, pattern=SLUG_PATTERN)
    name_zh: PlainText | None = Field(default=None, min_length=1, max_length=64)
    name_en: PlainText | None = Field(default=None, min_length=1, max_length=64)
    sort_order: int | None = Field(default=None, ge=0, le=9999)
    enabled: bool | None = None


class ActivityCategoryOut(ActivityCategoryBase):
    id: int
    created_at: UTCDatetime
    updated_at: UTCDatetime

    model_config = {"from_attributes": True}
