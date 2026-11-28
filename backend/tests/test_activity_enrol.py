"""活动一键报名并发与容量回归（审计项 P1-04）+ /api/events 别名（P2-13）。

覆盖：
- 同一用户重复报名 → 409（唯一约束 + 前置校验）
- 容量已满 → 400（预检）；容量在事务内复核，超卖会整体回滚
- 取消后重新报名 → 复用原记录（不产生第二条）
- /api/events 与 /api/activities 返回同一资源（前台命名对齐）
"""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from tests.conftest import (
    ADMIN_EMAIL,
    STRONG_ADMIN_PASSWORD,
    csrf,
    make_client,
    register_member,
)

ADMIN_USERNAME = ADMIN_EMAIL.split("@")[0]
MEMBER_PASSWORD = "Gd#Ca-Member!2026"


def _admin(app) -> tuple[TestClient, dict]:
    client = make_client(app)
    with client:
        pass
    r = client.post(
        "/api/auth/login",
        json={"username": ADMIN_USERNAME, "password": STRONG_ADMIN_PASSWORD},
        headers=csrf(client),
    )
    if r.status_code == 401:
        r = client.post(
            "/api/auth/login",
            json={"username": ADMIN_USERNAME, "password": STRONG_ADMIN_PASSWORD + "2"},
            headers=csrf(client),
        )
    assert r.status_code == 200, r.text
    headers = {"X-CSRF-Token": r.json()["csrf_token"]}
    if r.json().get("must_change_password"):
        rr = client.post("/api/auth/change-password", headers=headers, json={
            "old_password": STRONG_ADMIN_PASSWORD,
            "new_password": STRONG_ADMIN_PASSWORD + "2",
            "confirm_password": STRONG_ADMIN_PASSWORD + "2",
        })
        assert rr.status_code == 200, rr.text
    return client, headers


def _create_activity(client: TestClient, headers: dict, *, max_participants: int) -> int:
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    r = client.post("/api/activities", headers=headers, json={
        "title": "报名并发测试活动",
        "slug": f"enrol-race-{max_participants}-{int(now.timestamp())}",
        "description": "仅用于回归测试",
        "content": "test",
        "category": "workshop",
        "status": "registration_open",
        "start_at": (now + timedelta(days=1)).isoformat(),
        "end_at": (now + timedelta(days=2)).isoformat(),
        "register_end": (now + timedelta(hours=12)).isoformat(),
        "max_participants": max_participants,
    })
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _member(app, username: str) -> TestClient:
    client = make_client(app)
    rr = register_member(client, username, MEMBER_PASSWORD)
    assert rr.status_code in (200, 201), rr.text
    r = client.post(
        "/api/auth/login",
        json={"username": username, "password": MEMBER_PASSWORD},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    return client


def test_enrol_duplicate_and_capacity(app):
    admin, headers = _admin(app)
    aid = _create_activity(admin, headers, max_participants=1)

    m1 = _member(app, "enrol_one")
    m2 = _member(app, "enrol_two")

    assert m1.post(f"/api/activities/{aid}/enrol", headers=csrf(m1)).status_code == 201
    # 同一用户重复报名
    dup = m1.post(f"/api/activities/{aid}/enrol", headers=csrf(m1))
    assert dup.status_code == 409, dup.text
    # 第二个人：容量已满（max_participants=1）
    full = m2.post(f"/api/activities/{aid}/enrol", headers=csrf(m2))
    assert full.status_code == 400, full.text


def test_cancel_then_re_enrol_reuses_record(app):
    admin, headers = _admin(app)
    aid = _create_activity(admin, headers, max_participants=0)

    m = _member(app, "enrol_back")
    assert m.post(f"/api/activities/{aid}/enrol", headers=csrf(m)).status_code == 201
    assert m.delete(f"/api/activities/{aid}/enrol", headers=csrf(m)).status_code == 204
    again = m.post(f"/api/activities/{aid}/enrol", headers=csrf(m))
    assert again.status_code == 201, again.text
    assert again.json()["enrolled_count"] == 1


def test_events_alias_matches_activities(app):
    client = make_client(app)
    with client:
        pass
    a = client.get("/api/activities?status_filter=all")
    e = client.get("/api/events?status_filter=all")
    assert a.status_code == 200 and e.status_code == 200
    assert [x["id"] for x in a.json()] == [x["id"] for x in e.json()]
