"""全站可运营内容配置 Schema。

data 采用受控 JSON 对象：只允许管理员通过后台写入，前端按约定字段读取；
后端限制整体大小，避免把数据库当成文件仓库。
"""
import json
from typing import Any

from pydantic import BaseModel, Field, field_validator

from app.schemas.common import UTCDatetime


class SiteConfigUpdate(BaseModel):
    data: dict[str, Any] = Field(description="品牌 / 页脚 / 联系方式 / 关于页等配置")

    @field_validator("data")
    @classmethod
    def _size_guard(cls, value: dict[str, Any]) -> dict[str, Any]:
        raw = json.dumps(value, ensure_ascii=False)
        if len(raw) > 250_000:
            raise ValueError("站点内容过大（上限 250KB）")
        return value


class SiteConfigOut(BaseModel):
    data: dict[str, Any]
    updated_at: UTCDatetime | None = None

    model_config = {"from_attributes": True}
