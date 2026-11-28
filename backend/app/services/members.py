"""成员领域服务：列表过滤条件组装与 Excel 单元格解析。

不含 FastAPI 依赖，供 members 路由与后续批量导入任务复用。
"""
from sqlalchemy import select

from app.db.models import Member, MemberTerm
from app.utils.crud import apply_eq, apply_search


def filtered_member_stmt(term, archived, q, role_title):
    """/grouped 与 /export 共用的过滤条件组装。"""
    stmt = select(Member)
    if term:
        stmt = apply_eq(stmt, Member.term, MemberTerm(term))
    if archived is not None:
        stmt = apply_eq(stmt, Member.archived, archived)
    if role_title is not None:
        # 空字符串 = 未分组（role_title 为 NULL 或空串）
        if role_title == "":
            stmt = stmt.where(Member.role_title.is_(None) | (Member.role_title == ""))
        else:
            stmt = apply_eq(stmt, Member.role_title, role_title)
    stmt = apply_search(stmt, [Member.name, Member.role_title, Member.bio], q)
    return stmt


def clean_cell(v) -> str | None:
    if v is None:
        return None
    s = str(v).strip().replace("\n", " ")
    return s or None


def parse_term_cell(v) -> str | None:
    """届别单元格 → current/former；空为 None（新建默认 current，更新保持原值）；非法抛错。"""
    s = clean_cell(v)
    if s is None:
        return None
    if s in ("现任", "current"):
        return "current"
    if s in ("往届", "former"):
        return "former"
    raise ValueError(f"届别只能填「现任」或「往届」，当前为「{s}」")


def parse_intl_cell(v) -> bool | None:
    """留学生单元格 → True/False；空为 None（保持默认/原值）；非法抛错。"""
    s = clean_cell(v)
    if s is None:
        return None
    if s in ("是", "yes", "YES", "true", "TRUE", "1"):
        return True
    if s in ("否", "no", "NO", "false", "FALSE", "0"):
        return False
    raise ValueError(f"是否为留学生只能填「是」或「否」，当前为「{s}」")
