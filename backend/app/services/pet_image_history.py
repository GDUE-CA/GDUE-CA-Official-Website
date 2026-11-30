"""把聊天图片压成可落库的小缩略图。

原始 base64 不写数据库：一次最多 8 张、每张可到 6MB，直接存会让消息表失控。
这里只保留长边 160px 的 JPEG，用于刷新后回看对话气泡；模型本轮看到的仍是
请求里的原图。
"""
from __future__ import annotations

import base64
import binascii
from io import BytesIO
from typing import Any, Iterable

from PIL import Image, UnidentifiedImageError

THUMB_SIDE = 160
THUMB_QUALITY = 72
MAX_ITEMS = 8


def _thumbnail(raw: bytes) -> tuple[str, int, int] | None:
    try:
        with Image.open(BytesIO(raw)) as source:
            source.load()
            if getattr(source, "is_animated", False):
                source.seek(0)
            image = source.copy()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        return None

    image.thumbnail((THUMB_SIDE, THUMB_SIDE), Image.Resampling.LANCZOS)
    if image.mode in {"RGBA", "LA", "P"}:
        # 透明底转白底，避免 JPEG 出现黑块。
        rgba = image.convert("RGBA")
        canvas = Image.new("RGB", rgba.size, (255, 255, 255))
        canvas.paste(rgba, mask=rgba.getchannel("A"))
        image = canvas
    elif image.mode != "RGB":
        image = image.convert("RGB")

    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=THUMB_QUALITY, optimize=True)
    return base64.b64encode(buffer.getvalue()).decode("ascii"), image.width, image.height


def build_history_images(images: Iterable[Any]) -> list[dict]:
    """返回 `[{"name","mime","base64","width","height"}]`，坏图直接跳过。"""
    result: list[dict] = []
    for item in list(images)[:MAX_ITEMS]:
        raw_base64 = str(getattr(item, "base64", "") or "")
        if not raw_base64:
            continue
        try:
            raw = base64.b64decode(raw_base64, validate=True)
        except (binascii.Error, ValueError):
            continue
        thumb = _thumbnail(raw)
        if not thumb:
            continue
        encoded, width, height = thumb
        result.append({
            "name": str(getattr(item, "name", "image") or "image")[:120],
            "mime": "image/jpeg",
            "base64": encoded,
            "width": width,
            "height": height,
        })
    return result
