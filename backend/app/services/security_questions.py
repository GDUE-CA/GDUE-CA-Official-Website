"""安全问题领域逻辑：答案摘要与预设问题合法性校验。"""
import hashlib

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession


def security_answer_digest(answer: str) -> str:
    """答案规范化（去首尾空格 + 小写）后取 SHA-256，再交给 bcrypt（规避 72 字节上限）。"""
    return hashlib.sha256(answer.strip().lower().encode("utf-8")).hexdigest()


async def validate_preset_questions(db: AsyncSession, items) -> None:
    """API 层预设问题合法性校验（需查 DB）：is_custom=False 的 question 必须是
    历史 i18n key 或启用中题库的 zh/en 文本；非法 / 已停用抛 422。"""
    from app.core.security_questions import is_valid_preset_question
    for item in items:
        if not item.is_custom and not await is_valid_preset_question(db, item.question):
            raise HTTPException(status_code=422, detail="预设问题不合法或已停用")
