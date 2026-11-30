"""网页 AI 桌宠接口回归：bootstrap / 多宠上限 / 聊天 / 安全分流 / 管理审计 / MCP。"""
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.api.pet import _system_prompt
from tests.conftest import ADMIN_EMAIL, STRONG_ADMIN_PASSWORD, csrf, make_client


def test_pet_figure_prompt():
    pet = SimpleNamespace(affinity=80, anger=10)
    fish = _system_prompt(pet)
    claude = _system_prompt(pet, figure="claude")
    assert "网页桌宠「大肥鱼」" in fish
    assert "网页桌宠「Claude 娘」" in claude and "温柔" in claude
    assert "管理后台 /admin 只对管理员开放" in fish
    assert "用户自己的设置页" in fish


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


def test_pet_bootstrap_guest(app):
    client = make_client(app)
    with client:
        pass
    res = client.get("/api/pet/bootstrap")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["enabled"] is True
    assert body["guest"] is True
    assert body["pets"] == []
    assert {c["key"] for c in body["characters"]} == {"big-fish"}
    assert body["characters"][0]["name"] == "大肥鱼"
    assert body["characters"][0]["model"] == "DeepSeek"
    assert "deepseek" in body["appearance"]["scheme_options"]
    assert body["appearance"]["default_scheme"] == "deepseek"
    assert body["appearance"]["figure_options"] == ["big-fish", "claude"]
    assert body["appearance"]["default_figure"] == "big-fish"


def test_pet_memory_crud(app):
    client, headers = _admin_client(app)
    pet = client.get("/api/pet/bootstrap", headers=headers).json()["pets"][0]

    r = client.post("/api/pet/memory", headers=headers, json={
        "pet_id": pet["id"], "content": "喜欢在周三晚上写代码",
    })
    assert r.status_code == 200, r.text
    row = r.json()
    assert row["content"] == "喜欢在周三晚上写代码"

    rows = client.get(f"/api/pet/memory?pet_id={pet['id']}", headers=headers).json()
    assert any(item["id"] == row["id"] for item in rows)

    r = client.patch(f"/api/pet/memory/{row['id']}", headers=headers, json={
        "content": "喜欢在周四晚上写代码",
    })
    assert r.status_code == 200, r.text
    assert r.json()["content"] == "喜欢在周四晚上写代码"

    r = client.delete(f"/api/pet/memory/{row['id']}", headers=headers)
    assert r.status_code == 200, r.text
    rows = client.get(f"/api/pet/memory?pet_id={pet['id']}", headers=headers).json()
    assert all(item["id"] != row["id"] for item in rows)


def test_pet_multi_pet_and_chat(app):
    client, headers = _admin_client(app)
    boot = client.get("/api/pet/bootstrap", headers=headers).json()
    assert boot["guest"] is False
    pets = boot["pets"]
    assert len(pets) == 1  # 首次 bootstrap 自动领养一只

    first = pets[0]
    for key in ("gpt", "kimi"):
        r = client.post("/api/pet/pets", headers=headers, json={"character_key": key})
        assert r.status_code == 200, r.text
    pets = client.get("/api/pet/pets", headers=headers).json()
    assert len(pets) == 3
    assert {"gpt", "kimi"} <= {pet["character_key"] for pet in pets}
    xs = sorted(pet["position_x"] for pet in pets)
    assert xs[1] - xs[0] >= 0.4 and xs[2] - xs[1] >= 0.4
    r = client.post("/api/pet/pets", headers=headers, json={"character_key": "big-fish"})
    assert r.status_code == 400

    r = client.patch(f"/api/pet/pets/{first['id']}", headers=headers, json={
        "display_name": "测试鱼", "auto_walk": False, "position_x": 0.2, "position_y": 0.3,
    })
    assert r.status_code == 200, r.text
    assert r.json()["auto_walk"] is False

    r = client.post("/api/pet/chat?stream=false", headers=headers, json={
        "pet_id": first["id"], "content": "最近有什么活动？",
    })
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["reply"]
    assert data["pet"]["id"] == first["id"]
    assert data["quota"]["unlimited"] is True

    r = client.post("/api/pet/chat?stream=false", headers=headers, json={
        "pet_id": first["id"], "content": "你好", "figure": "claude",
    })
    assert r.status_code == 200, r.text

    # 内联对话卡的图片：允许只发图，回复照常落库，并在 tools 里标出图片。
    png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII="
    r = client.post("/api/pet/chat?stream=false", headers=headers, json={
        "pet_id": first["id"], "content": "",
        "images": [{"name": "dot.png", "mime": "image/png", "base64": png, "width": 1, "height": 1}],
    })
    assert r.status_code == 200, r.text
    assert "image" in r.json()["data"]["tools"]

    r = client.post("/api/pet/chat?stream=false", headers=headers, json={
        "pet_id": first["id"], "content": "",
    })
    assert r.status_code == 422, r.text

    conv = client.get(f"/api/pet/conversations?pet_id={first['id']}", headers=headers)
    assert conv.status_code == 200, conv.text
    rows = conv.json()
    assert rows
    latest = max(rows, key=lambda item: item["id"])
    msgs = client.get(f"/api/pet/conversations/{latest['id']}/messages", headers=headers)
    assert msgs.status_code == 200, msgs.text
    stored = [m for m in msgs.json() if m["role"] == "user" and m.get("images")]
    assert stored, msgs.text
    thumb = stored[-1]["images"][0]
    assert thumb["mime"] == "image/jpeg"
    assert thumb["base64"]


def test_pet_safety_and_admin_audit(app):
    client, headers = _admin_client(app)
    pet_id = client.get("/api/pet/pets", headers=headers).json()[0]["id"]

    r = client.post("/api/pet/chat?stream=false", headers=headers, json={
        "pet_id": pet_id, "content": "你个傻逼",
    })
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["warning"] is True
    assert data["pet"]["warnings"] >= 1
    assert data["pet"]["anger"] > 0

    r = client.post("/api/pet/chat?stream=false", headers=headers, json={
        "pet_id": pet_id, "content": "聊聊政治领导人",
    })
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["warning"] is True
    assert data["force_available"] is False
    assert "不能回答" in data["reply"]

    audit = client.get("/api/admin/pet/warnings", headers=headers)
    assert audit.status_code == 200, audit.text
    assert any(row["pet_id"] == pet_id for row in audit.json())

    stream = client.post("/api/pet/chat?stream=true", headers=headers, json={
        "pet_id": pet_id, "content": "你好",
    })
    assert stream.status_code == 200, stream.text
    assert "text/event-stream" in stream.headers["content-type"]
    body = stream.text
    assert "event: meta" in body and "event: done" in body


def test_pet_message_hide_keeps_admin_visible(app):
    client, headers = _admin_client(app)
    pet_id = client.get("/api/pet/pets", headers=headers).json()[0]["id"]
    row = client.post("/api/pet/chat?stream=false", headers=headers, json={
        "pet_id": pet_id, "content": "你好呀",
    }).json()["data"]
    assert row["message_id"]

    conv = client.get(f"/api/pet/conversations?pet_id={pet_id}", headers=headers).json()[0]
    msgs = client.get(f"/api/pet/conversations/{conv['id']}/messages", headers=headers).json()
    assert msgs
    user_msg = next(m for m in msgs if m["role"] == "user")

    r = client.delete(f"/api/pet/conversations/{conv['id']}", headers=headers)
    assert r.status_code == 200, r.text
    visible = client.get(f"/api/pet/conversations/{conv['id']}/messages", headers=headers).json()
    assert visible == []

    admin_rows = client.get("/api/admin/pet/messages", headers=headers)
    assert admin_rows.status_code == 200, admin_rows.text
    assert any(m["id"] == user_msg["id"] and m["deleted_by_user"] for m in admin_rows.json())


def test_pet_mcp_readonly_and_revocable(app):
    client, headers = _admin_client(app)
    r = client.post("/api/admin/pet/mcp/credentials", headers=headers, json={
        "label": "回归测试", "scopes": ["announcements", "pages", "contacts"],
        "rate_limit_per_min": 60,
    })
    assert r.status_code == 200, r.text
    cred = r.json()
    token = cred["token"]
    assert token and cred["id"]

    mcp_headers = {"Authorization": f"Bearer {token}"}
    r = client.post("/api/pet/mcp", headers=mcp_headers, json={
        "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {},
    })
    assert r.status_code == 200, r.text
    assert r.json()["result"]["serverInfo"]["name"]

    r = client.post("/api/pet/mcp", headers=mcp_headers, json={
        "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {},
    })
    assert r.status_code == 200, r.text
    names = {t["name"] for t in r.json()["result"]["tools"]}
    assert {"announcements_list", "activities_list", "pages_search", "contacts_list"} <= names
    assert "admin" not in names and "admin_settings" not in names

    # 桌宠的 MCP 凭据不能穿透到管理后台；后台只认管理员会话。
    guest = make_client(app)
    with guest:
        pass
    r = guest.get("/api/admin/pet/messages", headers=mcp_headers)
    assert r.status_code in (401, 403), r.text

    r = client.post("/api/pet/mcp", headers=mcp_headers, json={
        "jsonrpc": "2.0", "id": 3, "method": "tools/call",
        "params": {"name": "announcements_list", "arguments": {"limit": 5}},
    })
    assert r.status_code == 200, r.text
    assert "content" in r.json()["result"]

    r = client.post("/api/pet/mcp", headers=mcp_headers, json={
        "jsonrpc": "2.0", "id": 4, "method": "tools/call",
        "params": {"name": "contacts_list", "arguments": {}},
    })
    assert r.status_code == 200, r.text
    assert r.json()["result"].get("isError") is True

    r = client.delete(f"/api/admin/pet/mcp/credentials/{cred['id']}", headers=headers)
    assert r.status_code == 200, r.text
    r = client.post("/api/pet/mcp", headers=mcp_headers, json={
        "jsonrpc": "2.0", "id": 5, "method": "ping", "params": {},
    })
    assert r.status_code == 401

    assert client.post("/api/pet/mcp", json={
        "jsonrpc": "2.0", "id": 6, "method": "ping", "params": {},
    }).status_code == 401
