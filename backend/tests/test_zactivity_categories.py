"""活动分类标签回归测试（默认空、后台 CRUD、停用后前台隐藏）。"""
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


def test_categories_start_empty_and_admin_crud(app):
    client = make_client(app)
    with client:
        pass
    assert client.get("/api/activity-categories").json()["data"] == {"total": 0, "items": []}

    client, headers = _admin_client(app)
    created = client.post(
        "/api/admin/activity-categories",
        json={"slug": "workshop", "name_zh": "工作坊", "name_en": "Workshop", "sort_order": 10},
        headers=headers,
    )
    assert created.status_code == 200, created.text
    category_id = created.json()["data"]["id"]

    public = client.get("/api/activity-categories").json()["data"]
    assert public["total"] == 1
    assert public["items"][0]["slug"] == "workshop"

    disabled = client.put(
        f"/api/admin/activity-categories/{category_id}",
        json={"enabled": False},
        headers=headers,
    )
    assert disabled.status_code == 200, disabled.text
    assert client.get("/api/activity-categories").json()["data"]["total"] == 0

    deleted = client.delete(f"/api/admin/activity-categories/{category_id}", headers=headers)
    assert deleted.status_code == 200, deleted.text
    assert client.get("/api/activity-categories").json()["data"]["total"] == 0


def test_duplicate_slug_rejected(app):
    client, headers = _admin_client(app)
    payload = {"slug": "lecture", "name_zh": "讲座", "name_en": "Lecture"}
    first = client.post("/api/admin/activity-categories", json=payload, headers=headers)
    assert first.status_code == 200, first.text
    second = client.post("/api/admin/activity-categories", json=payload, headers=headers)
    assert second.status_code != 200
    # 清理，避免影响同库其他用例
    client.delete(
        f"/api/admin/activity-categories/{first.json()['data']['id']}", headers=headers
    )
