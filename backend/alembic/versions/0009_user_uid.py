"""users 新增对外稳定 UID（SSO / OIDC 绑定用）。

revision = "0009"（接在 0008 减弱动画之后）
- 新列 `uid`：`U` + 10 位 Crockford Base32，全局唯一、创建后不可变；
- 存量用户在同一迁移内回填，避免出现 NULL；
- SQLite 无法直接 ALTER 成 NOT NULL，列在库层保持 nullable，
  由 ORM `default=generate_uid` 保证所有新写入必有值。
"""
from __future__ import annotations

import secrets

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None

_UID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def _new_uid() -> str:
    return "U" + "".join(secrets.choice(_UID_ALPHABET) for _ in range(10))


def upgrade() -> None:
    bind = op.get_bind()
    if "users" not in set(sa.inspect(bind).get_table_names()):
        return

    columns = {c["name"] for c in sa.inspect(bind).get_columns("users")}
    if "uid" not in columns:
        op.add_column("users", sa.Column("uid", sa.String(length=16), nullable=True))

    used = {
        row[0]
        for row in bind.execute(sa.text("SELECT uid FROM users WHERE uid IS NOT NULL")).fetchall()
        if row[0]
    }
    rows = bind.execute(sa.text("SELECT id FROM users WHERE uid IS NULL")).fetchall()
    for (user_id,) in rows:
        uid = _new_uid()
        while uid in used:
            uid = _new_uid()
        used.add(uid)
        bind.execute(
            sa.text("UPDATE users SET uid = :uid WHERE id = :id"),
            {"uid": uid, "id": user_id},
        )

    indexes = {i["name"] for i in sa.inspect(bind).get_indexes("users")}
    if "ix_users_uid" not in indexes:
        op.create_index("ix_users_uid", "users", ["uid"], unique=True)


def downgrade() -> None:
    bind = op.get_bind()
    if "users" not in set(sa.inspect(bind).get_table_names()):
        return
    indexes = {i["name"] for i in sa.inspect(bind).get_indexes("users")}
    if "ix_users_uid" in indexes:
        op.drop_index("ix_users_uid", table_name="users")
    columns = {c["name"] for c in sa.inspect(bind).get_columns("users")}
    if "uid" in columns:
        op.drop_column("users", "uid")
