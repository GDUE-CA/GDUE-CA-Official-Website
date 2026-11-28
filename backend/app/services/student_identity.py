"""学号校验的服务层门面：把纯校验结果映射为 HTTP 错误。

为什么单独一层
    app/utils/student_id.py 保证零 HTTP 依赖（旧 utils/school.py 直接在工具层
    抛 HTTPException，属于审计里点过的分层问题）；API 与 service 统一从这里取
    "校验 + 抛 400"的行为，避免每处调用各写一套错误文案。
"""
from __future__ import annotations

from datetime import date

from fastapi import HTTPException

from app.utils.student_id import StudentId, StudentIdCheck, check


def inspect_student_id(raw: object, *, today: date | None = None) -> StudentIdCheck:
    """只校验不抛错：批量导入 / 管理端预检 / 日志留痕用。"""
    return check(raw, today=today)


def require_student_id(raw: object, *, today: date | None = None) -> StudentId:
    """硬校验失败抛 400（可读原因）；成功返回拆段结果。"""
    result = check(raw, today=today)
    if not result.ok:
        detail = result.message if not result.hint else f"{result.message}，{result.hint}"
        raise HTTPException(status_code=400, detail=detail)
    assert result.student is not None
    return result.student
