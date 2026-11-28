"""系统设置新增「日志语言」字段（system_settings.sys_log_language）。

revision = "0007"（接在 0006 活动分类之后）
取值 auto / zh / en：auto = 跟随运行机器的系统语言（识别不到时回退站点默认语言），
后台「系统设置 · 日志语言」保存后即时生效。默认 auto，老库补列后行为不变。
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    columns = {c["name"] for c in sa.inspect(bind).get_columns("system_settings")}
    if "sys_log_language" in columns:
        return
    op.add_column(
        "system_settings",
        sa.Column("sys_log_language", sa.String(length=8), nullable=True, server_default="auto"),
    )


def downgrade() -> None:
    op.drop_column("system_settings", "sys_log_language")
