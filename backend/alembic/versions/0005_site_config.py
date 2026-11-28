"""全站可运营内容配置（site_config）：品牌 / 页脚 / 联系方式 / 关于页。

revision = "0005"（接在 0004 友链之后）
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 0001 baseline 会按当前 models.py 建全部表；新装库走到这里时表可能已存在。
    # 保持幂等：已有表只推进版本，不重复建表。
    bind = op.get_bind()
    if "site_config" in set(sa.inspect(bind).get_table_names()):
        return

    op.create_table(
        "site_config",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("updated_by", sa.Integer(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(["updated_by"], ["users.id"]),
    )


def downgrade() -> None:
    op.drop_table("site_config")
