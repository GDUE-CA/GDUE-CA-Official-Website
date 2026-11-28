"""媒体库 Pydantic 模型（审计 P2-05：从 api/media.py 迁入）。"""
from pydantic import BaseModel

from app.schemas.common import UTCDatetime


class MediaFileOut(BaseModel):
    """文件资源输出（uploader_name 由列表接口回填）。"""
    model_config = {"from_attributes": True}

    id: int
    filename: str
    original_name: str | None = None
    mime: str
    size: int
    storage_path: str
    uploader_id: int | None = None
    uploader_name: str | None = None
    category: str
    created_at: UTCDatetime
