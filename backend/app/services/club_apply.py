"""社团报名服务：登录版与访客免注册版共用的字段填充规则。"""
from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import ClubApplyRecord, SysCollege, SysMajor
from app.schemas.club_apply import ClubApplySubmit
from app.services.student_identity import require_student_id


async def fill_school_fields(
    db: AsyncSession, row: ClubApplyRecord, req: ClubApplySubmit
) -> None:
    """校验学院/专业/学号，并回填报表文本字段（不写库、不提交）。"""
    college = await db.get(SysCollege, req.college_id)
    if not college or college.is_disabled:
        raise HTTPException(status_code=400, detail="所选学院不存在或已停用")
    major = await db.get(SysMajor, req.major_id)
    if not major or major.is_disabled or major.college_id != req.college_id:
        raise HTTPException(status_code=400, detail="所选专业不存在、已停用或不属于该学院")
    # 学号：11 位格式已在 schema 规整；此处按服务端时间判定年份区间
    require_student_id(req.student_id)

    row.student_id = req.student_id
    row.college_id = req.college_id
    row.major_id = req.major_id
    row.enroll_year = req.enroll_year
    row.class_suffix = req.class_suffix
    row.college = college.college_name
    row.major = major.major_name
    row.class_ = f"{req.enroll_year % 100:02d}{major.major_name}{req.class_suffix or ''}"
