"""多用户组权限：新增 users ↔ custom_roles 关联表。

用户可同时属于多个自定义角色组，权限按 allow > readonly > deny 合并。
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_custom_roles",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("role_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["role_id"], ["custom_roles.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("user_id", "role_id", name="uq_user_custom_role"),
        if_not_exists=True,
    )
    op.create_index("ix_user_custom_roles_user_id", "user_custom_roles", ["user_id"], unique=False, if_not_exists=True)
    op.create_index("ix_user_custom_roles_role_id", "user_custom_roles", ["role_id"], unique=False, if_not_exists=True)


def downgrade() -> None:
    op.drop_table("user_custom_roles")
