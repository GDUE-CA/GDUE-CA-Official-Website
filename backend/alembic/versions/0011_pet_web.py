"""网页 AI 桌宠：实例、会话、消息、记忆、警告、额度、友谊、MCP 凭据。

revision = "0011"
down_revision = "0010"
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "pet_user_states",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("ai_banned_until", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "pet_instances",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("character_key", sa.String(32), nullable=False, server_default="big-fish"),
        sa.Column("display_name", sa.String(64), nullable=True),
        sa.Column("position_x", sa.Float(), nullable=False, server_default="0.98"),
        sa.Column("position_y", sa.Float(), nullable=False, server_default="0.98"),
        sa.Column("order_index", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("auto_walk", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("collapsed", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("hidden", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("anger", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("affinity", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("warnings", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("pats", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("pokes", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("chat_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_pet_instances_user_order", "pet_instances", ["user_id", "order_index"])
    op.create_table(
        "pet_conversations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("pet_id", sa.Integer(), sa.ForeignKey("pet_instances.id"), nullable=False, index=True),
        sa.Column("character_key", sa.String(32), nullable=False, server_default="big-fish"),
        sa.Column("title", sa.String(120), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "pet_messages",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("conversation_id", sa.Integer(), sa.ForeignKey("pet_conversations.id"), nullable=False, index=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("role", sa.String(16), nullable=False, server_default="user"),
        sa.Column("content", sa.Text(), nullable=False, server_default=""),
        sa.Column("token_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("safety", sa.String(32), nullable=False, server_default="ok"),
        sa.Column("deleted_by_user", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_pet_messages_deleted", "pet_messages", ["deleted_by_user"])
    op.create_table(
        "pet_memories",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("pet_id", sa.Integer(), sa.ForeignKey("pet_instances.id"), nullable=False, index=True),
        sa.Column("character_key", sa.String(32), nullable=False, server_default="big-fish"),
        sa.Column("kind", sa.String(32), nullable=False, server_default="summary"),
        sa.Column("content", sa.Text(), nullable=False, server_default=""),
        sa.Column("importance", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("source_message_id", sa.Integer(), sa.ForeignKey("pet_messages.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "pet_warnings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("pet_id", sa.Integer(), sa.ForeignKey("pet_instances.id"), nullable=False, index=True),
        sa.Column("conversation_id", sa.Integer(), sa.ForeignKey("pet_conversations.id"), nullable=True),
        sa.Column("message_id", sa.Integer(), sa.ForeignKey("pet_messages.id"), nullable=True),
        sa.Column("reason", sa.String(64), nullable=False, server_default="abuse"),
        sa.Column("severity", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("detail", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "pet_quotas",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("day", sa.String(10), nullable=False, index=True),
        sa.Column("requests", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("user_id", "day", name="uq_pet_quota_user_day"),
    )
    op.create_table(
        "pet_friendships",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("pet_a_id", sa.Integer(), sa.ForeignKey("pet_instances.id"), nullable=False, index=True),
        sa.Column("pet_b_id", sa.Integer(), sa.ForeignKey("pet_instances.id"), nullable=False, index=True),
        sa.Column("points", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_together_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("user_id", "pet_a_id", "pet_b_id", name="uq_pet_friendship_pair"),
    )
    op.create_table(
        "pet_mcp_credentials",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("admin_user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("label", sa.String(80), nullable=False, server_default=""),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True, index=True),
        sa.Column("scopes", sa.JSON(), nullable=True),
        sa.Column("rate_limit_per_min", sa.Integer(), nullable=False, server_default="60"),
        sa.Column("revoked", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("last_used_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    for table in (
        "pet_mcp_credentials",
        "pet_friendships",
        "pet_quotas",
        "pet_warnings",
        "pet_memories",
        "pet_messages",
        "pet_conversations",
        "pet_instances",
        "pet_user_states",
    ):
        op.drop_table(table)
