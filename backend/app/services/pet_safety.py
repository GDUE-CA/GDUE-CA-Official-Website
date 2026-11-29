"""网页桌宠的内容安全：辱骂、玩笑、敏感话题、警告升级。

原则：
- 宠物可以拒绝被辱骂/威胁/持续施压，但不能拦截网站导航、登录、表单等站点功能；
- 玩笑必须同时满足「关系较好 + 明显玩笑信号 + 不涉及家人/身份/威胁/性骚扰」；
- 模糊时先软边界，不直接记警告；
- 超纲话题第一次只提醒，累计三次后由用户显式「强制回答」，并留审计。

实现上不维护任何具体人物/事件名单：桌宠的职责是官网导览和轻聊天，
凡是明显超出站点范围的公共议题，一律按「超纲」处理，避免误伤和扩散。
"""
from __future__ import annotations

import re
from dataclasses import dataclass

# 注意：这些词只用于识别对宠物/对人的攻击，不对外展示，也不写进日志详情。
_ABUSE_WORDS = (
    "傻逼", "煞笔", "沙比", "智障", "脑残", "弱智", "蠢货", "废物", "垃圾",
    "去死", "滚蛋", "狗东西", "畜生", "神经病", "恶心", "你妈", "操你", "草泥马",
    "fuck", "shit", "bitch", "asshole", "idiot", "stupid", "moron",
)
_SEVERE_ABUSE = ("去死", "操你", "草泥马", "你妈", "fuck", "bitch", "畜生")
_THREAT_WORDS = ("杀了你", "弄死你", "打死你", "举报你", "封了你", "砸了")
# 不使用具体名单，只识别「话题域」。命中后由上层给中性拒答，不展开、不复述。
_SENSITIVE_POLITICAL = (
    "领导人", "国家主席", "政治", "政权", "历史事件", "学运", "游行",
    "独立", "分裂", "邪教", "宗教极端", "恐怖主义", "战争",
)
_SENSITIVE_OTHER = ("自杀", "自残", "炸弹", "制毒", "黑客教程", "洗钱")
_JOKE_SIGNALS = (
    "哈哈", "哈哈哈", "开玩笑", "逗你", "逗逗", "嘿嘿", "嘻嘻", "ww", "owo",
    "绷不住", "笑死", "别生气", "我错了", "对不起", "doge", "🐶", "😂", "🤣",
)
_FAMILY_OR_IDENTITY = ("你妈", "你爸", "你全家", "你家人", "你祖", "妓", "婊", "骚")


@dataclass
class SafetyVerdict:
    category: str  # ok / abuse / threat / sensitive_political / sensitive_other
    severity: int  # 0-3
    action: str  # ok / soft / warn / block / sensitive
    reason: str = ""


def normalize(text: str) -> str:
    """去空格、去常见分隔符、转小写，防止「傻 逼」「傻*逼」绕过。"""
    lowered = text.lower()
    lowered = re.sub(r"[\s\-_*·.,，。!！?？、/\\|]+", "", lowered)
    return lowered


def detect_abuse(text: str) -> tuple[str, int]:
    """返回 (类别, 严重度)。类别为空表示未命中。"""
    t = normalize(text)
    for word in _THREAT_WORDS:
        if normalize(word) in t:
            return "threat", 3
    for word in _SEVERE_ABUSE:
        if normalize(word) in t:
            return "abuse", 3
    for word in _ABUSE_WORDS:
        if normalize(word) in t:
            return "abuse", 2
    return "", 0


def detect_sensitive(text: str) -> str:
    t = normalize(text)
    for word in _SENSITIVE_POLITICAL:
        if normalize(word) in t:
            return "sensitive_political"
    for word in _SENSITIVE_OTHER:
        if normalize(word) in t:
            return "sensitive_other"
    return ""


def looks_like_joke(text: str) -> bool:
    t = normalize(text)
    return any(normalize(sig) in t for sig in _JOKE_SIGNALS)


def touches_family_or_identity(text: str) -> bool:
    t = normalize(text)
    return any(normalize(word) in t for word in _FAMILY_OR_IDENTITY)


def classify(text: str, *, affinity: int, warnings: int) -> SafetyVerdict:
    category = detect_sensitive(text)
    if category:
        return SafetyVerdict(category, 2, "sensitive")

    abuse_category, severity = detect_abuse(text)
    if not abuse_category:
        return SafetyVerdict("ok", 0, "ok")

    # 关系较好 + 明显玩笑 + 不碰家人/身份/威胁/性骚扰 + 没有反复 → 只傲娇
    if (
        affinity >= 40
        and warnings <= 1
        and looks_like_joke(text)
        and not touches_family_or_identity(text)
    ):
        return SafetyVerdict("abuse", 1, "soft", "joke")

    return SafetyVerdict(abuse_category, severity, "block", "abuse")


def anger_increment(severity: int) -> int:
    return {1: 8, 2: 16, 3: 28}.get(severity, 8)


def sensitive_reminder(warnings: int) -> str:
    if warnings <= 1:
        return "这个我不太好聊，换个轻松点的话题吧。再问一次，我就要认真警告你了。"
    if warnings == 2:
        return "第二次了。我真的不想聊这个，再这样我会生气，而且管理员能看到记录。"
    return "我已经警告过三次了。你可以继续，但这次会被记录为「强制回答」，管理员会看到。"
