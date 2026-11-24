"""数据库会话与引擎。"""
from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core import db_trace  # noqa: F401 —— 注册数据库写操作审计事件
from app.core.config import get_settings

settings = get_settings()

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    future=True,
    # SQLite 需要 connect_args 兼容异步
    connect_args={"check_same_thread": False} if settings.DATABASE_URL.startswith("sqlite") else {},
)

async_session = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


async def get_db(request: Request):
    """FastAPI 依赖注入，提供一个事务内的会话。

    一律以 `Depends(get_db, scope="function")` 注入：接口函数返回后、响应发出前即提交 / 回滚。
    管理端中间件已创建请求级会话时直接复用（由中间件负责 close），避免双开连接。
    """
    shared = getattr(request.state, "shared_db", None)
    if shared is not None:
        try:
            yield shared
            await shared.commit()
        except Exception:
            await shared.rollback()
            raise
        return

    async with async_session() as s:
        try:
            yield s
            await s.commit()
        except Exception:
            await s.rollback()
            raise
