"""将 users.uid 从 Base32 方案统一为 9 位纯数字。

revision = "0010"（接在 0009 初始 UID 字段之后）
- 保留已是 9 位纯数字（首位 1–9）的 UID；
- 其余（如 0009 回填的 `U...` Base32）全部重新分配为 9 位纯数字；
- 唯一索引 `ix_users_uid` 继续有效，生成过程自行避让已占用值。
"""
from __future__ import annotations

import re
import secrets

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None

_UID_MIN = 100_000_000
_UID_MAX = 999_999_999
_NUMERIC_UID = re.compile(r"^[1-9]\d{8}$")


def _new_uid() -> str:
    return str(secrets.randbelow(_UID_MAX - _UID_MIN + 1) + _UID_MIN)


def upgrade() -> None:
    bind = op.get_bind()
    if "users" not in set(sa.inspect(bind).get_table_names()):
        return
    columns = {c["name"] for c in sa.inspect(bind).get_columns("users")}
    if "uid" not in columns:
        return

    rows = bind.execute(sa.text("SELECT id, uid FROM users")).fetchall()
    used = {uid for _, uid in rows if uid}
    for user_id, uid in rows:
        if uid and _NUMERIC_UID.match(uid):
            continue
        new_uid = _new_uid()
        while new_uid in used:
            new_uid = _new_uid()
        used.add(new_uid)
        bind.execute(
            sa.text("UPDATE users SET uid = :uid WHERE id = :id"),
            {"uid": new_uid, "id": user_id},
        )


def downgrade() -> None:
    # 数字 UID 无法还原为原随机 Base32；回退 0009 时该列会被整体删除。
    pass
