"""友链接口回归测试（公开只读 + 管理端 CRUD + 唯一约束）。"""
from fastapi.testclient import TestClient

from tests.conftest import ADMIN_EMAIL, STRONG_ADMIN_PASSWORD, csrf, make_client


def _admin_client(app) -> tuple[TestClient, dict]:
    """登录超管（兼容其他用例已改密的情况）。"""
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


def _create_body(url: str = "https://example.com/friend-test") -> dict:
    return {
        "name_zh": "测试友链",
        "name_en": "Test Friend",
        "description_zh": "回归测试用友链",
        "description_en": "Friend link for regression tests",
        "url": url,
        "logo_url": None,
        "category": "community",
        "tag": "测试",
        "accent": 2,
        "sort_order": 99,
        "enabled": True,
    }


def test_public_friends_starts_empty(app):
    """友链不再内置种子：新库公开列表为空，数据只由后台录入。"""
    client = make_client(app)
    with client:
        pass
    res = client.get("/api/friends")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["code"] == 0
    data = body["data"]
    assert data["total"] == 0
    assert data["items"] == []


def test_admin_friends_crud(app):
    client, headers = _admin_client(app)

    created = client.post("/api/admin/friends", json=_create_body(), headers=headers)
    assert created.status_code == 200, created.text
    row = created.json()["data"]
    link_id = row["id"]
    assert row["url"] == "https://example.com/friend-test"

    # 重复 URL 返回 409（业务码 CONFLICT）
    dup = client.post("/api/admin/friends", json=_create_body(), headers=headers)
    assert dup.status_code == 409, dup.text

    # 后台列表可按关键词搜索到刚创建的行
    listed = client.get("/api/admin/friends?q=Test%20Friend", headers=headers)
    assert listed.status_code == 200, listed.text
    assert any(item["id"] == link_id for item in listed.json()["data"]["items"])

    updated = client.put(
        f"/api/admin/friends/{link_id}",
        json={"name_zh": "测试友链（改）", "enabled": False},
        headers=headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["data"]["name_zh"] == "测试友链（改）"
    assert updated.json()["data"]["enabled"] is False

    # 必填字段不接受 null
    null_name = client.put(
        f"/api/admin/friends/{link_id}",
        json={"name_zh": None},
        headers=headers,
    )
    assert null_name.status_code == 422, null_name.text

    # 停用后公开接口不再返回
    public_after = client.get("/api/friends").json()["data"]
    assert all(item["id"] != link_id for item in public_after["items"])

    deleted = client.delete(f"/api/admin/friends/{link_id}", headers=headers)
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["data"]["id"] == link_id


def test_admin_friends_requires_auth(app):
    client = make_client(app)
    with client:
        pass
    res = client.get("/api/admin/friends")
    assert res.status_code in (401, 403), res.text
