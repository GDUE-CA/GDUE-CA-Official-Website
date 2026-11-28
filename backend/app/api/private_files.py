"""私密附件的鉴权下载端点。

/upload 静态挂载只暴露公开目录；memos / realname 下的文件必须经本端点，
按可见性 / 角色校验后才能读取，避免"猜不到文件名"式伪保护。
"""
from __future__ import annotations

import mimetypes
import re
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_optional_user
from app.db.models import Memo, MemoAttachment, MemoVisibility
from app.db.session import get_db

router = APIRouter(prefix="/api/files", tags=["files"])

_PRIVATE_DIRS = {"memos", "realname"}
_SAFE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_ADMIN_ROLES = {"admin", "super_admin", "editor"}


@router.get("/{category}/{filename}")
async def download_private_file(
    category: str,
    filename: str,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
    viewer: dict | None = Depends(get_optional_user),
):
    """按业务可见性返回私密附件；未登录 / 越权一律 401 / 403。"""
    if category not in _PRIVATE_DIRS or not _SAFE_NAME.fullmatch(filename):
        raise HTTPException(status_code=404, detail="文件不存在")

    uid = int(viewer["user_id"]) if viewer and viewer.get("user_id") else None
    role = str(viewer.get("role") or "") if viewer else ""

    if category == "memos":
        # N8：精确匹配完整 url，而非按文件名后缀 LIKE 全表扫描。
        # 附件上传端点登记的 url 形如 /api/files/memos/<filename>（见 memos.py），
        # 含分类前缀可避免跨目录同名文件误命中，也消除全表 LIKE 扫描。
        att = (await db.execute(
            select(MemoAttachment).where(
                MemoAttachment.url == f"/api/files/{category}/{filename}"
            )
        )).scalar_one_or_none()
        if att is None:
            raise HTTPException(status_code=404, detail="文件不存在")
        memo = await db.get(Memo, att.memo_id)
        if memo is None or memo.deleted_at or memo.admin_removed:
            raise HTTPException(status_code=404, detail="文件不存在")
        if memo.visibility == MemoVisibility.PUBLIC:
            pass  # 公开备忘录附件允许匿名访问
        elif viewer is None:
            raise HTTPException(status_code=401, detail="请先登录")
        elif memo.visibility == MemoVisibility.PRIVATE and uid != memo.author_id:
            # 模型约定：私密备忘录仅作者本人可见，后台管理员也不例外
            raise HTTPException(status_code=403, detail="无权访问该附件")
        elif role not in _ADMIN_ROLES:
            raise HTTPException(status_code=403, detail="无权访问该附件")
    else:
        if viewer is None:
            raise HTTPException(status_code=401, detail="请先登录")
        if role not in _ADMIN_ROLES:
            raise HTTPException(status_code=403, detail="无权访问该附件")

    path = Path("uploads") / category / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")
    media_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    return FileResponse(path, media_type=media_type)
