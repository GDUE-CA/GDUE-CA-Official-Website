"""友链表（friend_links）：前台 /friends 与后台友链管理的数据源。

revision = "0004"（接在 0003 历史可空性修正之后）
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 0001 baseline 会按当前 models.py 建全部表；新装库走到这里时表可能已存在。
    # 因此本迁移对“表已建好”保持幂等，只负责把版本推进到 0004。
    bind = op.get_bind()
    if "friend_links" in set(sa.inspect(bind).get_table_names()):
        return

    op.create_table(
        "friend_links",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name_zh", sa.String(length=64), nullable=False),
        sa.Column("name_en", sa.String(length=64), nullable=False),
        sa.Column("description_zh", sa.String(length=300), nullable=False, server_default=""),
        sa.Column("description_en", sa.String(length=300), nullable=False, server_default=""),
        sa.Column("url", sa.String(length=512), nullable=False),
        sa.Column("logo_url", sa.String(length=512), nullable=True),
        sa.Column("category", sa.String(length=16), nullable=False, server_default="campus"),
        sa.Column("tag", sa.String(length=16), nullable=False, server_default=""),
        sa.Column("accent", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_friend_links_url", "friend_links", ["url"], unique=True)
    op.create_index("ix_friend_links_category", "friend_links", ["category"])
    op.create_index("ix_friend_links_enabled", "friend_links", ["enabled"])


def downgrade() -> None:
    op.drop_index("ix_friend_links_enabled", table_name="friend_links")
    op.drop_index("ix_friend_links_category", table_name="friend_links")
    op.drop_index("ix_friend_links_url", table_name="friend_links")
    op.drop_table("friend_links")
