"""健康检查：轻量端点 + 依赖探测的 deep 端点。

GET /health       → 只证明进程活着（不含 DB 探活，避免误判）
GET /health/deep  → DB SELECT 1 / 磁盘余量 / 可选 Redis PING；失败返回 503
"""
from __future__ import annotations

import os
import shutil
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter
from sqlalchemy import text

from app.core.bizcode import BizCode
from app.core.config import PROJECT_VERSION, get_settings
from app.core.responses import fail, ok
from app.db.session import engine

router = APIRouter(tags=["health"])


def _git_sha() -> str:
    """优先环境变量；部署脚本落盘的 .deploy_version 作为容器内回退。"""
    env_sha = os.environ.get("GIT_SHA", "").strip()
    if env_sha:
        return env_sha
    try:
        return (Path(__file__).resolve().parents[2] / ".deploy_version").read_text(
            encoding="utf-8"
        ).strip()
    except OSError:
        return ""


def _payload(status: str) -> dict:
    return {
        "status": status,
        "service": "gdueca-backend",
        "version": PROJECT_VERSION,
        "git_sha": _git_sha(),
        # 后端永远 UTC 存储、ISO 输出；前端按需做时区本地化
        "time": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace(
            "+00:00", "Z"
        ),
    }


# 双路径：/health 是进程内直连口径；/api/health 是同源反代口径。
# 部署探针（deploy.yml）、容器 HEALTHCHECK（docker healthcheck.sh）、前端 /api/health/deep
# 都走 /api/*，而 nginx / Caddy 反代保留 /api 前缀，因此必须提供带前缀的别名，
# 否则探针会一直 404（历史上就是这样静默失败的）。
@router.get("/api/health", include_in_schema=False)
@router.get("/health")
async def health():
    """轻量健康检查：返回新壳 + 服务版本信息（不含 DB 探活，避免误判）。"""
    return ok(data=_payload("ok"))


@router.get("/api/health/deep", include_in_schema=False)
@router.get("/health/deep")
async def health_deep():
    """深度健康检查：任一依赖不可用即 503，供部署探针与容器 HEALTHCHECK 使用。"""
    problems: list[str] = []
    settings = get_settings()

    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
    except Exception:
        problems.append("database")

    try:
        usage = shutil.disk_usage(".")
        if usage.free < 256 * 1024 * 1024:
            problems.append("disk_space")
    except Exception:
        problems.append("disk_space")

    if settings.REDIS_URL:
        try:
            import redis.asyncio as aioredis

            client = aioredis.from_url(settings.REDIS_URL, socket_connect_timeout=2)
            try:
                await client.ping()
            finally:
                await client.aclose()
        except Exception:
            problems.append("redis")

    if problems:
        return fail(
            BizCode.INTERNAL_ERROR,
            http_status=503,
            reason="dependency unavailable: " + ", ".join(problems),
            data=_payload("degraded"),
        )
    return ok(data=_payload("ok"))
