"""桌宠模型工具循环的最小回归：定义、消息结构、ask/confirm、历史缩略图。"""
import base64
from io import BytesIO
from types import SimpleNamespace

import pytest
from PIL import Image

from app.api.pet import CHAT_TOOLS, _generate_with_tools, _run_chat_tool
from app.schemas.pet import ChatRequest
from app.services.pet_gateway import (
    GatewayCompletion,
    GatewayToolCall,
    GatewayUsage,
    _normalize_messages,
)
from app.services.pet_image_history import build_history_images


def test_chat_tools_do_not_expose_admin():
    names = {item["function"]["name"] for item in CHAT_TOOLS}
    assert {"search_site", "ask_user", "confirm_open_page"} <= names
    for item in CHAT_TOOLS:
        assert "admin" not in item["function"]["name"].lower()


def test_normalize_keeps_tool_messages():
    msgs = _normalize_messages([
        {"role": "assistant", "content": "", "tool_calls": [
            {"id": "c1", "type": "function", "function": {"name": "ask_user", "arguments": "{}"}},
        ]},
        {"role": "tool", "tool_call_id": "c1", "content": '{"ok": true}'},
    ])
    assert msgs[0]["tool_calls"][0]["id"] == "c1"
    assert msgs[1]["role"] == "tool" and msgs[1]["tool_call_id"] == "c1"


@pytest.mark.asyncio
async def test_ask_and_confirm_tool_results():
    ask = await _run_chat_tool(None, "ask_user", {
        "question": "先看哪个？", "options": ["公告", "活动"],
    })
    assert ask["ui"]["type"] == "ask" and ask["ui"]["options"] == ["公告", "活动"]

    confirm = await _run_chat_tool(None, "confirm_open_page", {
        "path": "/announcements", "label": "打开公告",
    })
    assert confirm["ui"]["type"] == "confirm" and confirm["ui"]["path"] == "/announcements"

    blocked = await _run_chat_tool(None, "confirm_open_page", {
        "path": "/admin", "label": "打开后台",
    })
    assert "ui" not in blocked
    assert blocked["final"].startswith("这个页面我不能打开")


@pytest.mark.asyncio
async def test_admin_refusal_returns_without_second_model_call(monkeypatch):
    calls = 0

    async def fake_complete(*args, **kwargs):
        nonlocal calls
        calls += 1
        return GatewayCompletion(
            text="",
            usage=GatewayUsage(total_tokens=1),
            mock=False,
            tool_calls=[GatewayToolCall(
                id="c1", name="confirm_open_page",
                arguments={"path": "/admin", "label": "打开后台"},
            )],
        )

    monkeypatch.setattr("app.api.pet.gateway.complete_with_tools", fake_complete)
    payload = ChatRequest(pet_id=1, content="打开后台")
    text, _, _, executed, ui = await _generate_with_tools(
        None, [{"role": "user", "content": "打开后台"}], {}, payload, "打开后台",
    )
    assert text.startswith("这个页面我不能打开")
    assert calls == 1
    assert ui is None


def test_history_images_are_small_and_reset_to_jpeg():
    source = Image.new("RGB", (900, 600), (56, 160, 220))
    raw = BytesIO()
    source.save(raw, format="PNG")
    encoded = base64.b64encode(raw.getvalue()).decode("ascii")
    rows = build_history_images([
        SimpleNamespace(name="site.png", mime="image/png", base64=encoded),
        SimpleNamespace(name="bad.png", mime="image/png", base64="not-base64"),
    ])
    assert len(rows) == 1
    row = rows[0]
    assert row["mime"] == "image/jpeg"
    assert max(row["width"], row["height"]) <= 160
    stored = Image.open(BytesIO(base64.b64decode(row["base64"])))
    assert stored.format == "JPEG"

