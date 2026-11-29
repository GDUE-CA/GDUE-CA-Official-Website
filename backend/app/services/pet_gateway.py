"""轻量 AI 网关：任何 OpenAI-compatible /chat/completions 端点。

设计目标：
- 不绑定单一厂商：DeepSeek / OpenAI / 自建 one-api、new-api、LiteLLM 都可接；
- 未配置 base_url 或 api_key 时自动走 mock，开发和演示零成本；
- 同时支持流式（SSE）与非流式，流式失败由上层降级；
- 不在这里做安全判断和额度，只负责「把消息发出去、把字收回来」。
"""
from __future__ import annotations

import json
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any

import httpx

from app.core.config import get_settings


class GatewayError(RuntimeError):
    """上游网关不可用 / 返回异常。"""


@dataclass
class GatewayUsage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0

    @property
    def estimated(self) -> int:
        return max(self.total_tokens, self.prompt_tokens + self.completion_tokens)


@dataclass
class GatewayToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass
class GatewayCompletion:
    text: str
    usage: GatewayUsage
    mock: bool
    tool_calls: list[GatewayToolCall]


def estimate_tokens(text: str) -> int:
    """粗略 token 估算：中文约 1 字 1 token，英文约 4 字符 1 token。

    这里宁可高估一点，额度是防滥用用的，不需要和厂商账单完全一致。
    """
    if not text:
        return 0
    chinese = sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")
    other = len(text) - chinese
    return max(1, chinese + other // 3)


def mock_reply(character_name: str, user_text: str, page_title: str | None = None) -> str:
    """没有配置真实模型时的拟人回复，保证前端全链路可验收。

    注意：mock 不回声用户原文。真实模型由上层做安全分流，mock 也不应成为
    「把敏感原文复述一遍」的旁路。
    """
    text = user_text.strip()
    where = f"在「{page_title}」这边" if page_title else "在站内"
    templates = [
        f"我在呢，{where}陪你。要不要我帮你看看最近的公告和活动？",
        f"嗯嗯，{character_name}听到啦。你可以问我站内的公告、活动，或者页面入口在哪。",
        f"这个我还在学。不过你先别走，我可以带你去页面里逛逛，或者你把想问的再说具体一点。",
        f"我先把这句话收好。等我接入真正的模型之后，会回答得更像我自己。",
    ]
    # 用文本长度做一个稳定选择，避免每次同一个问题跳来跳去
    return templates[len(text) % len(templates)]


def _normalize_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """裁掉过长历史，同时保留 OpenAI vision 的 content 分块和工具调用。

    系统/历史消息通常是纯文本；最后一条用户消息可能带 `image_url` 分块，
    工具循环里还会有 `tool` 消息与 assistant 的 `tool_calls`，都必须原样保留。
    """
    cleaned: list[dict[str, Any]] = []
    for item in messages:
        role = str(item.get("role", "user"))
        if role not in {"system", "user", "assistant", "tool"}:
            continue
        if role == "tool":
            content = item.get("content")
            if isinstance(content, str) and content:
                cleaned.append({
                    "role": "tool",
                    "tool_call_id": item.get("tool_call_id"),
                    "content": content[:4000],
                })
            continue
        content = item.get("content")
        if isinstance(content, str):
            text = content[:8000]
            if not text and not item.get("tool_calls"):
                continue
            msg: dict[str, Any] = {"role": role, "content": text}
            if role == "assistant" and item.get("tool_calls"):
                msg["tool_calls"] = item["tool_calls"]
            cleaned.append(msg)
            continue
        if not isinstance(content, list):
            continue
        parts: list[dict[str, Any]] = []
        for part in content:
            if not isinstance(part, dict):
                continue
            if part.get("type") == "text":
                text = str(part.get("text") or "")[:8000]
                if text:
                    parts.append({"type": "text", "text": text})
            elif part.get("type") == "image_url" and isinstance(part.get("image_url"), dict):
                parts.append(part)
        if parts:
            cleaned.append({"role": role, "content": parts})
    return cleaned[-20:]


class AIGateway:
    def __init__(self) -> None:
        self.settings = get_settings()

    @property
    def configured(self) -> bool:
        return bool(self.settings.PET_AI_API_KEY.strip() and self.settings.PET_AI_BASE_URL.strip())

    def _base(self, base_url: str | None = None) -> str:
        return (base_url or self.settings.PET_AI_BASE_URL).strip().rstrip("/")

    def _configured(self, base_url: str | None = None) -> bool:
        return bool(self.settings.PET_AI_API_KEY.strip() and self._base(base_url))

    def endpoint(self, base_url: str | None = None) -> str:
        base = self._base(base_url)
        if not base:
            return ""
        # 兼容用户填 https://api.deepseek.com 或 https://api.deepseek.com/v1
        if base.endswith("/chat/completions"):
            return base
        return f"{base}/chat/completions"

    def _payload(self, messages: list[dict[str, Any]], stream: bool, model: str | None = None,
                 tools: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "model": (model or self.settings.PET_AI_MODEL).strip(),
            "messages": _normalize_messages(messages),
            "stream": stream,
            "temperature": 0.75,
            "max_tokens": 600,
            "stream_options": {"include_usage": True} if stream else None,
        }
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        return payload

    async def complete(
        self,
        messages: list[dict[str, Any]],
        *,
        fallback_name: str = "桌宠",
        page_title: str | None = None,
        user_text: str = "",
        model: str | None = None,
        base_url: str | None = None,
    ) -> tuple[str, GatewayUsage, bool]:
        """非流式。返回 (文本, 用量, 是否 mock)。"""
        if not self._configured(base_url):
            text = mock_reply(fallback_name, user_text, page_title)
            return text, GatewayUsage(total_tokens=estimate_tokens(text)), True

        payload = self._payload(messages, stream=False, model=model)
        payload.pop("stream_options", None)
        headers = {
            "Authorization": f"Bearer {self.settings.PET_AI_API_KEY.strip()}",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(timeout=self.settings.PET_AI_TIMEOUT_SECONDS) as client:
                resp = await client.post(self.endpoint(base_url), json=payload, headers=headers)
                if resp.status_code >= 400:
                    raise GatewayError(f"upstream {resp.status_code}: {resp.text[:200]}")
                data = resp.json()
        except (httpx.HTTPError, ValueError, GatewayError) as exc:
            raise GatewayError(str(exc)) from exc

        try:
            choice = data["choices"][0]
            text = (choice["message"].get("content") or "").strip()
            usage_raw = data.get("usage") or {}
            usage = GatewayUsage(
                prompt_tokens=int(usage_raw.get("prompt_tokens") or 0),
                completion_tokens=int(usage_raw.get("completion_tokens") or 0),
                total_tokens=int(usage_raw.get("total_tokens") or 0),
            )
        except (KeyError, IndexError, TypeError) as exc:
            raise GatewayError("上游返回结构不认识") from exc
        if not text:
            raise GatewayError("上游返回空内容")
        return text, usage, False

    async def complete_with_tools(
        self,
        messages: list[dict[str, Any]],
        *,
        tools: list[dict[str, Any]],
        fallback_name: str = "桌宠",
        page_title: str | None = None,
        user_text: str = "",
        model: str | None = None,
        base_url: str | None = None,
    ) -> GatewayCompletion:
        """带工具的非流式补全，供聊天循环逐轮调用。"""
        if not self._configured(base_url):
            text = mock_reply(fallback_name, user_text, page_title)
            return GatewayCompletion(
                text=text,
                usage=GatewayUsage(total_tokens=estimate_tokens(text)),
                mock=True,
                tool_calls=[],
            )

        payload = self._payload(messages, stream=False, model=model, tools=tools)
        payload.pop("stream_options", None)
        headers = {
            "Authorization": f"Bearer {self.settings.PET_AI_API_KEY.strip()}",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(timeout=self.settings.PET_AI_TIMEOUT_SECONDS) as client:
                resp = await client.post(self.endpoint(base_url), json=payload, headers=headers)
                if resp.status_code >= 400:
                    raise GatewayError(f"upstream {resp.status_code}: {resp.text[:200]}")
                data = resp.json()
        except (httpx.HTTPError, ValueError, GatewayError) as exc:
            raise GatewayError(str(exc)) from exc

        try:
            choice = data["choices"][0]
            message = choice["message"]
            text = (message.get("content") or "").strip()
            raw_calls = message.get("tool_calls") or []
            usage_raw = data.get("usage") or {}
            usage = GatewayUsage(
                prompt_tokens=int(usage_raw.get("prompt_tokens") or 0),
                completion_tokens=int(usage_raw.get("completion_tokens") or 0),
                total_tokens=int(usage_raw.get("total_tokens") or 0),
            )
        except (KeyError, IndexError, TypeError) as exc:
            raise GatewayError("上游返回结构不认识") from exc

        calls: list[GatewayToolCall] = []
        for item in raw_calls:
            fn = item.get("function") or {}
            raw_args = fn.get("arguments") or "{}"
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
            except (ValueError, TypeError):
                args = {}
            if not isinstance(args, dict):
                args = {}
            calls.append(GatewayToolCall(
                id=str(item.get("id") or ""),
                name=str(fn.get("name") or ""),
                arguments=args,
            ))
        if not text and not calls:
            raise GatewayError("上游返回空内容")
        return GatewayCompletion(text=text, usage=usage, mock=False, tool_calls=calls)

    async def stream(
        self,
        messages: list[dict[str, Any]],
        *,
        fallback_name: str = "桌宠",
        page_title: str | None = None,
        user_text: str = "",
        model: str | None = None,
        base_url: str | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        """流式。事件：{"type":"delta","text":...} 或 {"type":"done","usage":...,"mock":bool}。"""
        if not self._configured(base_url):
            text = mock_reply(fallback_name, user_text, page_title)
            for i in range(0, len(text), 12):
                yield {"type": "delta", "text": text[i:i + 12]}
            yield {
                "type": "done",
                "usage": GatewayUsage(total_tokens=estimate_tokens(text)),
                "mock": True,
            }
            return

        payload = self._payload(messages, stream=True, model=model)
        headers = {
            "Authorization": f"Bearer {self.settings.PET_AI_API_KEY.strip()}",
            "Content-Type": "application/json",
        }
        usage = GatewayUsage()
        try:
            async with httpx.AsyncClient(timeout=self.settings.PET_AI_TIMEOUT_SECONDS) as client:
                async with client.stream("POST", self.endpoint(base_url), json=payload, headers=headers) as resp:
                    if resp.status_code >= 400:
                        body = (await resp.aread()).decode("utf-8", "ignore")[:200]
                        raise GatewayError(f"upstream {resp.status_code}: {body}")
                    async for line in resp.aiter_lines():
                        line = line.strip()
                        if not line or not line.startswith("data:"):
                            continue
                        raw = line[5:].strip()
                        if raw == "[DONE]":
                            break
                        try:
                            data = json.loads(raw)
                        except ValueError:
                            continue
                        usage_raw = data.get("usage") or {}
                        if usage_raw:
                            usage = GatewayUsage(
                                prompt_tokens=int(usage_raw.get("prompt_tokens") or 0),
                                completion_tokens=int(usage_raw.get("completion_tokens") or 0),
                                total_tokens=int(usage_raw.get("total_tokens") or 0),
                            )
                        choices = data.get("choices") or []
                        if not choices:
                            continue
                        delta = (choices[0].get("delta") or {}).get("content") or ""
                        if delta:
                            yield {"type": "delta", "text": delta}
        except (httpx.HTTPError, ValueError, GatewayError) as exc:
            raise GatewayError(str(exc)) from exc

        yield {"type": "done", "usage": usage, "mock": False}


gateway = AIGateway()
