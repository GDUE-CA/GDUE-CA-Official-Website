"""审计日志 / DB trace Pydantic 模型（审计 P2-05：从 api/audit.py 迁入）。"""
from pydantic import BaseModel, Field

from app.schemas.common import UTCDatetime


class AuditLogOut(BaseModel):
    """操作日志输出（username 由列表接口回填；actor 为 Break-Glass 操作者标识）。"""
    id: int
    user_id: int | None = None
    username: str | None = None
    actor: str | None = None
    action: str
    target: str | None = None
    detail: str | None = None
    ip: str | None = None
    request_id: str | None = None
    # 数据库写操作 trace id（同事务的行级变更见 /api/admin/db-traces/{trace_id}）
    trace_id: str | None = None
    created_at: UTCDatetime


class DbTraceOut(BaseModel):
    trace_id: str
    request_id: str | None = None
    source: str
    user_id: int | None = None
    username: str | None = None
    actor: str | None = None
    method: str | None = None
    path: str | None = None
    ip: str | None = None
    created_at: UTCDatetime


class DbChangeOut(BaseModel):
    """changes：insert → {列: 新值}；update → {列: [旧值, 新值]}；delete → {列: 旧值}；
    bulk_update / bulk_delete → {statement, params}。敏感列值为 ***。"""
    id: int
    table_name: str
    row_pk: str | None = None
    op: str
    changes: dict | None = None
    created_at: UTCDatetime

    model_config = {"from_attributes": True}


class BGConfirmRequest(BaseModel):
    action: str = Field(max_length=64)
    target: str | None = Field(default=None, max_length=128)
    confirmed: bool
