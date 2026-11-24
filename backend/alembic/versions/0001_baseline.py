"""baseline：按当前 models.py 建立全部表（幂等），作为 schema 版本起点。

upgrade 使用 create_all(checkfirst=True)：新库一次建齐，存量库不破坏已有数据。
历史列可空性修正由 0003 处理；后续变更必须新增 revision，禁止回到启动期 DDL。
"""
from __future__ import annotations

import os
import sys

from alembic import op

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from app.db.models import Base  # noqa: E402

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    Base.metadata.create_all(bind=op.get_bind())


def downgrade() -> None:
    raise RuntimeError("0001 是 schema 基线，不可回滚；请新建 revision 修正问题。")
