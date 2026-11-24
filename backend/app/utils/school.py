"""学号规则：与 HTTP 层无关的纯校验，供 API 与 services 共用。"""
from __future__ import annotations

from datetime import datetime, timezone

from fastapi import HTTPException

# 学号入学年份允许区间：[server_year - 8, server_year]
STUDENT_ID_YEAR_BACKTRACK = 8


def server_year() -> int:
    """以后端服务器时间为准（禁止使用浏览器客户端时间）。"""
    return datetime.now(timezone.utc).year


def validate_student_id_year(student_id: str) -> None:
    prefix_year = 2000 + int(student_id[:2])
    current = server_year()
    lower, upper = current - STUDENT_ID_YEAR_BACKTRACK, current
    if prefix_year < lower or prefix_year > upper:
        raise HTTPException(
            status_code=400,
            detail=f"学号开头年份不在允许范围（{lower}-{upper}），如确属特殊情况，请联系管理员人工录入",
        )
