"""表单内容自动翻译接口 Pydantic 模型与限额常量。

从 api/translations.py 迁入（审计 P2-05：router 内不再声明 BaseModel）。
"""
from pydantic import BaseModel, Field

# 单次批量上限与单条文本长度上限（路由与模型共用）
MAX_ITEMS = 40
MAX_TEXT_LEN = 2000


class BatchItem(BaseModel):
    key: str = Field(min_length=1, max_length=128)
    text: str = Field(min_length=1, max_length=MAX_TEXT_LEN)
    source_lang: str | None = None


class BatchRequest(BaseModel):
    items: list[BatchItem] = Field(max_length=MAX_ITEMS)
    target_lang: str
