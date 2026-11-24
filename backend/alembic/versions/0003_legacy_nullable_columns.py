"""历史列可空性修正：把旧版本中 NOT NULL 的列改为可空。

- users.student_id：访客/免学号账号引入后不再必填
- club_apply_records.user_id：访客免注册报名无账号
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

_TARGETS = (
    ("users", "student_id", sa.String(32)),
    ("club_apply_records", "user_id", sa.Integer()),
)


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())
    for table, column, coltype in _TARGETS:
        if table not in tables:
            continue
        cols = {c["name"]: c for c in inspector.get_columns(table)}
        if column not in cols or cols[column]["nullable"]:
            continue
        with op.batch_alter_table(table) as batch:
            batch.alter_column(
                column,
                existing_type=coltype,
                nullable=True,
                existing_nullable=False,
            )


def downgrade() -> None:
    raise RuntimeError("0003 为历史兼容性修正，不可回滚。")
