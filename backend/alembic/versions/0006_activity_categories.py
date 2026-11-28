"""活动分类标签表（activity_categories）。

revision = "0006"（接在 0005 站点内容之后）
默认不写入任何种子：前台默认只有「全部活动」，分类由后台添加。
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if "activity_categories" in set(sa.inspect(bind).get_table_names()):
        return

    op.create_table(
        "activity_categories",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("slug", sa.String(length=64), nullable=False),
        sa.Column("name_zh", sa.String(length=64), nullable=False),
        sa.Column("name_en", sa.String(length=64), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_index(
        "ix_activity_categories_slug", "activity_categories", ["slug"], unique=True
    )
    op.create_index(
        "ix_activity_categories_enabled", "activity_categories", ["enabled"]
    )


def downgrade() -> None:
    op.drop_table("activity_categories")
