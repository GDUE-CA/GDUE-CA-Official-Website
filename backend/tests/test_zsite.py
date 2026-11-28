"""站点内容配置回归测试（公开只读 + 管理端保存/恢复 + 权限）。"""
from copy import deepcopy

from fastapi.testclient import TestClient

from tests.conftest import ADMIN_EMAIL, STRONG_ADMIN_PASSWORD, csrf, make_client


def _admin_client(app) -> tuple[TestClient, dict]:
    client = make_client(app)
    with client:
        pass
    username = ADMIN_EMAIL.split("@")[0]
    res = client.post(
        "/api/auth/login",
        json={"username": username, "password": STRONG_ADMIN_PASSWORD},
        headers=csrf(client),
    )
    if res.status_code == 401:
        res = client.post(
            "/api/auth/login",
            json={"username": username, "password": STRONG_ADMIN_PASSWORD + "2"},
            headers=csrf(client),
        )
    assert res.status_code == 200, res.text
    headers = {"X-CSRF-Token": res.json()["csrf_token"]}
    if res.json()["must_change_password"]:
        r = client.post("/api/auth/change-password", headers=headers, json={
            "old_password": STRONG_ADMIN_PASSWORD,
            "new_password": STRONG_ADMIN_PASSWORD + "2",
            "confirm_password": STRONG_ADMIN_PASSWORD + "2",
        })
        assert r.status_code == 200, r.text
    return client, headers


def test_public_site_config_has_footer_and_about(app):
    client = make_client(app)
    with client:
        pass
    res = client.get("/api/site-config")
    assert res.status_code == 200, res.text
    body = res.json()
    data = body["data"]
    assert data["brand"]["short_name"] == "GDUECA"
    # 联系方式没有代码默认值：新库由管理员在后台填写，迁移时随 site_config 一起走。
    assert "email" in data["footer"]
    assert "address" in data["footer"]
    assert "icp" in data["footer"]
    assert len(data["about"]["timeline"]) == 6
    assert "contacts" not in data["about"]


def test_admin_site_config_update_and_reset(app):
    client, headers = _admin_client(app)
    original = client.get("/api/site-config").json()["data"]
    payload = deepcopy(original)
    payload["footer"]["email"] = "qa-site-config@example.com"
    payload["brand"]["tagline"]["zh-cn"] = "回归测试标语"
    payload["brand"]["repo_url"] = "https://github.com/example/repo"
    payload["footer"]["icp"] = "粤ICP备12345678号"

    res = client.put("/api/admin/site-config", json={"data": payload}, headers=headers)
    assert res.status_code == 200, res.text
    saved = res.json()["data"]
    assert saved["footer"]["email"] == "qa-site-config@example.com"

    public = client.get("/api/site-config").json()["data"]
    assert public["footer"]["email"] == "qa-site-config@example.com"
    assert public["brand"]["tagline"]["zh-cn"] == "回归测试标语"

    reset = client.post("/api/admin/site-config/reset", headers=headers)
    assert reset.status_code == 200, reset.text
    # 恢复默认只重置文案，邮箱 / 地址 / GitHub / 源码仓库等部署数据必须保留。
    assert reset.json()["data"]["footer"]["email"] == "qa-site-config@example.com"
    assert reset.json()["data"]["footer"]["icp"] == "粤ICP备12345678号"
    assert reset.json()["data"]["brand"]["repo_url"] == "https://github.com/example/repo"


def test_site_config_requires_auth(app):
    client = make_client(app)
    with client:
        pass
    assert client.get("/api/admin/site-config").status_code == 401
    assert client.put("/api/admin/site-config", json={"data": {}}).status_code == 401
