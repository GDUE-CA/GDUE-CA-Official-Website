#!/usr/bin/env python3
"""启动脚本：dev 监听全部网卡（IPv4 + IPv6 双栈），prod 只监听回环。

监听地址 / 端口
    HOST 留空时按环境自动选择（见 Settings.bind_host）：
        dev  → "::"       IPv4 + IPv6 全接口，便于手机 / 局域网机器直接联调
        prod → "127.0.0.1" 仅回环，公网 IPv4 / IPv6 不可直达（对外入口只有 Nginx / Caddy）
    显式 HOST 会覆盖自动选择；prod 下若绑定非回环地址，本脚本直接拒绝启动。
"""
import os
import socket

import uvicorn

from app.core.config import get_settings
from app.core.host_policy import is_loopback_host

LISTEN_BACKLOG = 2048


def dual_stack_sockets(port: int) -> list[socket.socket]:
    """为 "::"（全接口）准备 IPv4 + IPv6 两个监听 socket。

    Windows 的 IPV6_V6ONLY 默认是 1：只绑 "::" 的单个 socket 收不到 IPv4 请求
    （实测 127.0.0.1 / 局域网 IPv4 均被拒绝连接）。因此这里显式拆成两个 socket：
        IPv6 "::"（IPV6_V6ONLY=1，只收 IPv6）
        IPv4 "0.0.0.0"（只收 IPv4）
    非全接口（127.0.0.1 / ::1 / 具体地址）不需要拆分，返回空列表让 uvicorn 自行绑定。
    """
    if port <= 0:
        return []

    s6 = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    s6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
    s6.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s6.bind(("::", port))
    s6.listen(LISTEN_BACKLOG)

    s4 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s4.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s4.bind(("0.0.0.0", port))
    s4.listen(LISTEN_BACKLOG)
    return [s6, s4]


if __name__ == "__main__":
    settings = get_settings()
    host = settings.bind_host

    # 生产只允许回环：这是"公网 IPv4 / IPv6 都访问不到"的第一道也是最强的一道保证。
    # 容器化场景若必须监听 0.0.0.0（同 Pod 内反代），显式设 ALLOW_NONLOOPBACK_BIND=1 并自负风险。
    if not settings.is_dev and not is_loopback_host(host) and os.environ.get("ALLOW_NONLOOPBACK_BIND") != "1":
        raise SystemExit(
            f"拒绝启动：ENVIRONMENT=prod 但监听地址为 {host}（非回环）。\n"
            "生产环境只允许 127.0.0.1 / ::1，对外入口请交给 Nginx / Caddy 反代。\n"
            "确有必要（如容器内反代）请显式设置 ALLOW_NONLOOPBACK_BIND=1。"
        )

    # 唯一受支持的启动入口：worker 数显式写入环境变量，
    # 让 app.main._validate_topology() 在每个 worker 的 lifespan 中都能看到同一约束。
    workers = max(1, int(os.environ.get("WEB_CONCURRENCY", "1")))
    os.environ["WEB_CONCURRENCY"] = str(workers)

    config = uvicorn.Config(
        "app.main:app",
        host=host,
        port=settings.PORT,
        workers=workers,
        # 访问日志由 app.core.trace 中间件输出（统一格式 + traceId），关闭 uvicorn 自带的
        access_log=False,
        # 不让 uvicorn 套用自己的日志配置，沿用 app.core.log 的统一格式
        log_config=None,
        # 关闭 uvicorn 自带的代理头改写：客户端 IP / 协议 / traceId 统一由
        # app.core.middleware 按 TRUSTED_PROXIES 判定，避免两层逻辑叠加
        proxy_headers=False,
        reload=False,
        log_level="info",
    )

    # 全接口 + 单 worker（开发模式）走显式双栈 socket；多 worker 由 uvicorn 自己绑定。
    sockets = dual_stack_sockets(settings.PORT) if host == "::" and workers == 1 else []
    listen_desc = "open IPv4 0.0.0.0 + IPv6 ::" if sockets else f"bind {host}"
    print(
        f"[run] ENVIRONMENT={'dev' if settings.is_dev else 'prod'}  "
        f"{listen_desc}:{settings.PORT}  workers={workers}"
    )

    if sockets:
        uvicorn.Server(config).run(sockets=sockets)
    else:
        uvicorn.run(
            "app.main:app",
            host=host,
            port=settings.PORT,
            workers=workers,
            access_log=False,
            log_config=None,
            proxy_headers=False,
            reload=False,
            log_level="info",
        )
