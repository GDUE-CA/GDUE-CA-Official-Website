"""Host 准入策略单测：纯函数，不建库、不启 TestClient。

覆盖"dev 全放行 / prod 拒绝 IP 直连 / prod 域名白名单"三组规则，
与 tests/conftest.py 的 API 夹具无关，可单独运行：
    cd backend && python -m pytest tests/test_host_policy.py -q
"""
import pytest

from app.core.host_policy import host_allowed, is_ip_literal_host, is_loopback_host


@pytest.mark.parametrize(
    "host,expected",
    [
        ("1.2.3.4", True),
        ("203.0.113.7", True),
        ("::1", True),
        ("2001:db8::1", True),
        ("[2001:db8::1]", True),   # 调用方通常已剥括号，这里保证幂等
        ("gdueca.com", False),
        ("www.gdueca.com", False),
        ("localhost", False),
        ("", False),
    ],
)
def test_is_ip_literal_host(host, expected):
    assert is_ip_literal_host(host) is expected


@pytest.mark.parametrize(
    "value,expected",
    [
        ("127.0.0.1", True),
        ("127.0.0.2", True),
        ("::1", True),
        ("[::1]", True),
        ("localhost", True),
        ("LOCALHOST", True),
        ("::", False),            # 全接口，不是回环
        ("0.0.0.0", False),
        ("192.168.1.20", False),
        ("2001:db8::1", False),
        ("", False),
    ],
)
def test_is_loopback_host(value, expected):
    assert is_loopback_host(value) is expected


def test_dev_always_allowed():
    assert host_allowed("1.2.3.4", path="/api/auth/login", allowed_hosts=[],
                        client_is_loopback=False, is_dev=True)
    assert host_allowed("::1", path="/", allowed_hosts=["gdueca.com"],
                        client_is_loopback=False, is_dev=True)


def test_prod_rejects_ip_literal_host():
    # 公网 IP 直连任意业务路径 → 拒绝
    assert not host_allowed("1.2.3.4", path="/api/auth/login", allowed_hosts=[],
                            client_is_loopback=False, is_dev=False)
    assert not host_allowed("2001:db8::1", path="/zh-CN", allowed_hosts=[],
                            client_is_loopback=False, is_dev=False)
    # 即使是回环来源，业务路径也不放行 IP Host（只有健康探测例外）
    assert not host_allowed("127.0.0.1", path="/api/auth/login", allowed_hosts=[],
                            client_is_loopback=True, is_dev=False)


def test_prod_allows_loopback_health_probe():
    for path in ("/health", "/health/deep", "/api/health", "/api/health/deep"):
        assert host_allowed("127.0.0.1", path=path, allowed_hosts=[],
                            client_is_loopback=True, is_dev=False)
        assert host_allowed("::1", path=path, allowed_hosts=[],
                            client_is_loopback=True, is_dev=False)
    # 非回环来源的健康探测同样拒绝
    assert not host_allowed("127.0.0.1", path="/api/health/deep", allowed_hosts=[],
                            client_is_loopback=False, is_dev=False)


def test_prod_domain_host():
    # 未配置白名单：任意域名放行（真正的约束在反代 server_name + 证书）
    assert host_allowed("gdueca.com", path="/", allowed_hosts=[], client_is_loopback=False, is_dev=False)
    # 配置白名单：必须命中
    assert host_allowed("gdueca.com", path="/", allowed_hosts=["gdueca.com"],
                        client_is_loopback=False, is_dev=False)
    assert not host_allowed("evil.example", path="/", allowed_hosts=["gdueca.com"],
                            client_is_loopback=False, is_dev=False)
