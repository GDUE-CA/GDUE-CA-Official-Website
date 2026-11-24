"""Memo 可见性规则：纯 SQL 表达式构造，可脱离 HTTP 单测。"""
from __future__ import annotations

from sqlalchemy import and_, or_

from app.db.models import Memo


def visibility_clause(uid: int | None):
    """public 全体可见；member_only 已登录可见；private 仅作者本人可见。"""
    clauses = [Memo.visibility == "public"]
    if uid is not None:
        clauses.append(Memo.visibility == "member_only")
        clauses.append(and_(Memo.author_id == uid, Memo.visibility == "private"))
    return or_(*clauses)
