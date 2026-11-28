"""监听与 Host 准入策略（纯函数，无 Web 框架依赖）。

目标 / Goal
    开发时前后端监听全部网卡（IPv4 + IPv6），手机 / 局域网机器直接联调；
    生产时只监听回环地址，公网 IPv4 / IPv6 在 TCP 层不可达，唯一入口是 Nginx / Caddy。

两条防线 / Two layers
    1. 绑定层 —— Settings.bind_host：dev 用 "::"（v4+v6 双栈），prod 用 127.0.0.1。
    2. 应用层 —— host_allowed()：prod 拒绝 Host 为 IP 字面量的请求，
       防止反向代理被误配成对外监听后有人用 IP 直连绕过域名 / CDN。

    ipaddress 只判字面量，不做 DNS 解析；端口与 [] 包裹已在调用方剥离。
"""
from __future__ import annotations

import ipaddress
from typing import Iterable

# 允许"IP 直连"的健康探测路径：仅当来源是回环时放行（部署脚本 / systemd / 容器 HEALTHCHECK 用 127.0.0.1 探活）
HEALTH_PATHS = frozenset({"/health", "/health/deep", "/api/health", "/api/health/deep"})


def is_ip_literal_host(host: str) -> bool:
    """Host 是否为 IPv4 / IPv6 字面量（如 1.2.3.4、::1、2001:db8::1）。"""
    candidate = (host or "").strip().strip("[]")
    if not candidate:
        return False
    try:
        ipaddress.ip_address(candidate)
    except ValueError:
        return False
    return True


def is_loopback_host(value: str) -> bool:
    """是否回环地址 / 回环主机名。"""
    candidate = (value or "").strip().strip("[]").lower()
    if not candidate:
        return False
    if candidate == "localhost":
        return True
    try:
        return ipaddress.ip_address(candidate).is_loopback
    except ValueError:
        return False


def host_allowed(
    host: str,
    *,
    path: str,
    allowed_hosts: Iterable[str],
    client_is_loopback: bool,
    is_dev: bool,
) -> bool:
    """生产环境的 Host 准入判定。

    - dev：一律放行（本地可能用 127.0.0.1 / localhost / 局域网 IP / 自定义域名）。
    - prod + IP 字面量 Host：只放行"回环来源 + 健康探测路径"，其余 403。
    - prod + 域名 Host：配置了 allowed_hosts 时必须在白名单内；未配置则放行任意域名
      （绑定已是回环，真正的对外入口由反代按 server_name / 证书约束）。
    """
    if is_dev:
        return True
    if is_ip_literal_host(host):
        return client_is_loopback and path in HEALTH_PATHS
    if allowed_hosts:
        return host.lower() in {h.strip().lower() for h in allowed_hosts if h.strip()}
    return True
