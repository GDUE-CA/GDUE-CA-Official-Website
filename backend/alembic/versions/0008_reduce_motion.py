"""用户显示偏好新增「减弱动画」开关（user_display_preferences.reduce_motion）。

revision = "0008"（接在 0007 日志语言之后）
默认 false：老库补列后保持动画开启，用户可在 /setting/display 主动打开。
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if "user_display_preferences" not in set(sa.inspect(bind).get_table_names()):
        return
    columns = {c["name"] for c in sa.inspect(bind).get_columns("user_display_preferences")}
    if "reduce_motion" in columns:
        return
    op.add_column(
        "user_display_preferences",
        sa.Column("reduce_motion", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("user_display_preferences", "reduce_motion")
