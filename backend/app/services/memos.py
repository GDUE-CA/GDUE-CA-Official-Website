"""Memo 领域服务：软删过滤与作者归属规则。

只接收显式传入的 AsyncSession，不读取 Request，可脱离 HTTP 单测。
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.bizcode import BizCode
from app.core.exceptions import BizException
from app.db.models import Memo


async def load_memo(
    db: AsyncSession,
    memo_id: int,
    *,
    include_deleted: bool = False,
    require_owner: int | None = None,
) -> Memo:
    """加载 Memo：默认排除软删除；require_owner 指定时校验作者归属。"""
    stmt = select(Memo).where(Memo.id == memo_id)
    if not include_deleted:
        stmt = stmt.where(Memo.deleted_at.is_(None))
    memo = (await db.execute(stmt)).scalar_one_or_none()
    if not memo:
        raise BizException(BizCode.NOT_FOUND, reason="Memo 不存在")
    if require_owner is not None and memo.author_id != require_owner:
        raise BizException(BizCode.FORBIDDEN, reason="仅作者本人可操作此 Memo")
    return memo
