"""统一日志：request id / 写操作 trace id 上下文、配色、双语、文本 / JSON 两种格式。

设计要点
- 每个请求一个 request id（contextvars 传递，异步安全），自动写入该请求期间的所有日志
- 请求产生数据库写操作时另分配 trace id（见 app.core.db_trace），日志行同时带上
- 文本模式（LOG_FORMAT=text）：终端配色 + 列对齐 + 站点时区时间戳，access 与业务日志两种排版
- JSON 模式（LOG_FORMAT=json）：一行一个 JSON，字段与文本模式一致，便于日志系统采集
- 语言：LOG_LANG / 后台「系统设置 · 日志语言」决定 zh / en / auto（auto = 跟随机器系统语言）
- uvicorn / uvicorn.error 统一走本格式；uvicorn.access 关闭，由 trace 中间件输出访问日志
"""
import json
import locale as _locale
import logging
import os
import re
import sys
import uuid
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core.log_i18n import translate

# 当前请求的 request id；请求之外（启动、后台任务）为 "-"
request_id_var: ContextVar[str] = ContextVar("request_id", default="-")
# 当前请求的数据库写操作 trace id 读取函数（由 app.core.db_trace 注册，避免循环导入）
_trace_id_getter = lambda: None  # noqa: E731

# 上游传入的 request id 只接受这个格式，防止日志注入与超长值
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._-]{8,64}$")

# 访问日志等附加字段（logger.info(..., extra={...})），JSON 模式下原样输出
_EXTRA_FIELDS = ("method", "path", "status", "duration_ms", "client_ip", "user_id")

# 文本模式列宽：除「路径」外所有列定宽，路径放在行尾——
# 长路径只会让这一行往右延展，不会把后面的状态码 / 耗时挤歪（旧版把路径塞中间就会错位）
_LEVEL_WIDTH = 10      # [CRITICAL] 是最长的级别标签
_METHOD_WIDTH = 6
_DURATION_WIDTH = 7
_IP_WIDTH = 15         # IPv4 最大长度，IPv6 超宽时只影响其后的列
_LOGGER_WIDTH = 22

# ---------------------------------------------------------------- 运行时配置
_config: dict[str, Any] = {
    "fmt": "text",
    "color": "auto",      # auto / always / never
    "lang": "auto",       # auto / zh / en（来自环境变量 LOG_LANG）
    "timezone": "",       # IANA；空 = 站点默认时区 → Asia/Shanghai
    "time_mode": "local",  # local（按站点时区显示并标偏移）/ utc（显示 UTC-Z）
    "reqid": "short",     # short（前 8 位）/ full
    "use_color": False,
}
# 站点级上下文（后台「系统设置」里的默认语言 / 时区 / 日志语言），main 启动与保存后刷新
_site: dict[str, Any] = {"locale": None, "timezone": None, "log_language": None}


def new_request_id() -> str:
    return uuid.uuid4().hex


def sanitize_request_id(value: str | None) -> str | None:
    """校验上游传入的 request id；不合法返回 None。"""
    if value and _REQUEST_ID_RE.fullmatch(value.strip()):
        return value.strip()
    return None


def current_request_id() -> str:
    return request_id_var.get()


def current_trace_id() -> str | None:
    """当前请求已分配的数据库写操作 trace id；无写操作 / 请求之外为 None。"""
    return _trace_id_getter()


def set_trace_id_getter(getter) -> None:
    global _trace_id_getter
    _trace_id_getter = getter


def set_site_log_context(
    *,
    locale: str | None = None,
    timezone: str | None = None,
    log_language: str | None = None,
) -> None:
    """刷新站点级日志上下文（启动完成后、后台保存设置后调用）。

    - locale：站点默认语言（如 zh-cn），auto 模式的兜底
    - timezone：站点默认时区，决定日志时间戳（空 = 机器本地时区）
    - log_language：后台配置 auto / zh / en
    传 None 表示该项保持不变（后台只改语言时不必回填时区 / 语言）
    """
    if locale is not None:
        _site["locale"] = locale
    if timezone is not None:
        _site["timezone"] = timezone
    if log_language is not None:
        _site["log_language"] = log_language


def _windows_ui_language() -> str | None:
    """Windows 显示语言（GetUserDefaultUILanguage 的 LCID 主语言 ID，真实反映系统语言）。

    Python 的 locale.getlocale() 在 Windows 上受 CRT / UTF-8 模式影响，经常读不到中文，
    所以 Windows 优先走这套 API；0x04 = 中文，0x09 = 英语，其它语言统一按英文日志处理。
    """
    try:
        import ctypes

        primary = ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF
    except Exception:
        return None
    if primary == 0x04:
        return "zh"
    return "en"


def _machine_language() -> str | None:
    """日志 auto 模式使用的「计算机显示语言」：进程环境变量 → Windows UI 语言 → locale。"""
    for key in ("LC_ALL", "LC_MESSAGES", "LANG"):
        raw = os.environ.get(key)
        if raw:
            tag = raw.split(".")[0].replace("-", "_").lower()
            if tag.startswith("zh"):
                return "zh"
            if tag[:2] in ("en", "de", "fr", "es", "it", "pt", "ja", "ko"):
                return "en"
    if sys.platform == "win32":
        lang = _windows_ui_language()
        if lang:
            return lang
    try:
        tag = (_locale.getlocale()[0] or "").replace("-", "_").lower()
    except Exception:
        tag = ""
    if tag.startswith("zh"):
        return "zh"
    if tag:
        return "en"
    return None


def current_log_language() -> str:
    """当前日志语言：zh / en。

    优先级：后台设置（zh/en）→ 环境变量 LOG_LANG（zh/en）→ 机器系统语言 → 站点默认语言 → zh
    """
    forced = (_site.get("log_language") or "").strip().lower()
    if forced in ("zh", "en"):
        return forced
    forced = (_config.get("lang") or "").strip().lower()
    if forced in ("zh", "en"):
        return forced
    return _machine_language() or _site_language() or "zh"


def _site_language() -> str | None:
    loc = (_site.get("locale") or "").strip().lower()
    if not loc:
        return None
    return "zh" if loc.startswith("zh") else "en"


# ---------------------------------------------------------------- 配色
_RESET = "\033[0m"
_LEVEL_CODES = {
    "DEBUG": "\033[36m",        # 青
    "INFO": "\033[32m",         # 绿
    "WARNING": "\033[33m",      # 黄
    "ERROR": "\033[31m",        # 红
    "CRITICAL": "\033[1;41m",   # 红底加粗
}

# 时间戳三格分色：日期（亮蓝）／时刻（亮白）／时区（亮品红）
_TIME_DATE = "\033[94m"
_TIME_CLOCK = "\033[97m"
_TIME_ZONE = "\033[95m"


def _status_code(status: int) -> str:
    """状态码只保留三种语义色：2xx 成功绿 / 3xx 转向黄 / 4xx、5xx 错误红。

    3xx 不是「成功」，但也不属于失败，用黄色表示需要注意的跳转；
    4xx（403、404 等）与 5xx 一律红色，5xx 再加粗以区分服务端故障。
    """
    if 200 <= status < 300:
        return "\033[32m"        # 2xx 绿
    if 300 <= status < 400:
        return "\033[33m"        # 3xx 黄
    if 400 <= status < 500:
        return "\033[31m"        # 4xx 红
    if 500 <= status < 600:
        return "\033[1;31m"      # 5xx 红 + 加粗
    return "\033[2m"             # 1xx / 非法值：暗色，不占用三色语义


def _duration_code(ms: float) -> str:
    if ms >= 2000:
        return "\033[1;31m"
    if ms >= 500:
        return "\033[33m"
    return "\033[2m"


def _paint(text: str, code: str | None) -> str:
    if not _config["use_color"] or not code:
        return text
    return f"{code}{text}{_RESET}"


def _enable_windows_vt() -> None:
    """Windows 控制台开启 ANSI 转义（Windows Terminal 默认支持，conhost 需要显式开启）。"""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        mode = ctypes.c_uint32()
        handle = kernel32.GetStdHandle(-11)  # STD_OUTPUT_HANDLE
        if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            kernel32.SetConsoleMode(handle, mode.value | 0x0004)
    except Exception:
        pass


def _resolve_color(mode: str) -> bool:
    mode = (mode or "auto").strip().lower()
    if mode == "never":
        return False
    no_color = os.environ.get("NO_COLOR")
    if mode != "always" and no_color:
        return False
    if mode == "always":
        return True
    try:
        return sys.stdout.isatty()
    except Exception:
        return False


# ---------------------------------------------------------------- 时间戳
_tz_cache: dict[str, Any] = {"key": None, "tz": None}


def _tzinfo():
    """日志时间戳时区：LOG_TIMEZONE → 站点默认时区 → Asia/Shanghai（与站点默认时区一致）。

    这么兜底是为了避免启动早期（数据库尚未读取）与之后的日志时区跳变：
    进程内所有行都用同一个时区，运维对时间时不需要心算。
    """
    tz_name = (
        (_config.get("timezone") or "").strip()
        or (_site.get("timezone") or "").strip()
        or "Asia/Shanghai"
    )
    key = tz_name
    if _tz_cache["key"] != key:
        try:
            from zoneinfo import ZoneInfo

            tz = ZoneInfo(tz_name)
        except Exception:
            tz = None
        _tz_cache["key"] = key
        _tz_cache["tz"] = tz
    return _tz_cache["tz"]


def _utc_dt(record: logging.LogRecord) -> datetime:
    return datetime.fromtimestamp(record.created, tz=timezone.utc)


def _local_dt(record: logging.LogRecord) -> datetime:
    return datetime.fromtimestamp(record.created, tz=_tzinfo())


def _offset_label(dt: datetime) -> str:
    """UTC 偏移 + 时区缩写，如 +08:00 CST；UTC 本身只写 Z。"""
    offset = dt.utcoffset()
    if offset is None or offset == timedelta(0):
        return "Z"
    total_minutes = int(offset.total_seconds()) // 60
    sign = "+" if total_minutes >= 0 else "-"
    hours, minutes = divmod(abs(total_minutes), 60)
    offset_text = f"{sign}{hours:02d}:{minutes:02d}"
    abbr = (dt.tzname() or "").strip()
    # 缩写可能是 UTC+08:00 这类机器生成值，只保留人类可读的字母缩写（CST / JST / BST ...）
    if abbr and abbr.isalpha() and abbr.upper() not in ("UTC", "GMT"):
        return f"{offset_text} {abbr}"
    return offset_text


def _time_cells(record: logging.LogRecord) -> tuple[str, str, str]:
    """拆成「日期 / 时刻 / 时区」三格，分别上色，便于扫读。

    LOG_TIME_MODE=local（默认）：按站点时区显示并标明偏移（+08:00 CST）
    LOG_TIME_MODE=utc：显示标准 UTC，时区格写 Z（日志严格按 UTC 归档的场景）
    """
    dt = _utc_dt(record) if (_config.get("time_mode") or "local") == "utc" else _local_dt(record)
    date_part = dt.strftime("%Y-%m-%d")
    time_part = dt.strftime("%H:%M:%S.") + f"{dt.microsecond // 1000:03d}"
    return date_part, time_part, _offset_label(dt)


def _iso_utc(record: logging.LogRecord) -> str:
    """JSON 归档用时间戳：一律 UTC-Z（ISO 8601），跨机器 / 跨时区无可歧义。"""
    return _utc_dt(record).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _iso_local(record: logging.LogRecord) -> str:
    """本地阅读用时间戳：站点时区 + 明确偏移量。"""
    return _local_dt(record).isoformat(timespec="milliseconds")


# ---------------------------------------------------------------- 文案本地化
class RequestContextFilter(logging.Filter):
    """给每条日志注入 request_id，以及（已产生数据库写操作时的）trace_id。"""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get()
        record.trace_id = current_trace_id()
        return True


def _message(record: logging.LogRecord) -> str:
    """取本地化后的日志文案（占位符在本地化之后才插值，保证两种语言格式一致）。"""
    template = record.msg
    if isinstance(template, str):
        template = translate(template, current_log_language())
    if not record.args:
        return template if isinstance(template, str) else str(template)
    try:
        return template % record.args
    except (TypeError, ValueError, KeyError):
        return f"{template} {record.args}"


# ---------------------------------------------------------------- 文本格式
def _fmt_duration(ms: float) -> str:
    if ms >= 1000:
        return f"{ms / 1000:.2f}s"
    if ms >= 100:
        return f"{ms:.0f}ms"
    return f"{ms:.1f}ms"


def _request_ids(record: logging.LogRecord) -> str:
    """request id / trace id 单元格的纯文本（不含上色与分隔空格）。"""
    rid = getattr(record, "request_id", "-") or "-"
    parts: list[str] = []
    if rid != "-":
        parts.append(f"req={rid if _config['reqid'] == 'full' else rid[:8]}")
    tid = getattr(record, "trace_id", None)
    if tid:
        parts.append(f"trace={tid if _config['reqid'] == 'full' else tid[:8]}")
    return " ".join(parts)


def _request_tail(record: logging.LogRecord) -> str:
    ids = _request_ids(record)
    return ("  " + _paint(ids, "\033[2m")) if ids else ""


def _level_cell(record: logging.LogRecord, code: str | None) -> str:
    """级别标签统一写成 [INFO]，定宽 10 保证后面的时间列从同一列开始。"""
    return _paint(f"{f'[{record.levelname}]':<{_LEVEL_WIDTH}}", code)


def _painted_time(record: logging.LogRecord) -> str:
    """时间三格分开上色：日期 / 时刻 / 时区，扫一眼就能定位到哪一天、几点、哪个时区。"""
    date_part, time_part, tz_part = _time_cells(record)
    return (
        f"{_paint(date_part, _TIME_DATE)}"
        f" {_paint(time_part, _TIME_CLOCK)}"
        f" {_paint(f'{tz_part:<9}', _TIME_ZONE)}"
    )


class TextFormatter(logging.Formatter):
    """终端排版：时间 级别 主体（access 走「方法 路径 状态 耗时 IP」，业务日志走「logger 文案」）。"""

    def format(self, record: logging.LogRecord) -> str:
        message = _message(record)
        ts = _painted_time(record)

        if getattr(record, "path", None) is not None and getattr(record, "status", None) is not None:
            line = self._access_line(record, ts)
        else:
            line = self._app_line(record, ts, message)

        if record.exc_info:
            line += "\n" + _paint(self.formatException(record.exc_info), "\033[31m")
        return line

    def _access_line(self, record: logging.LogRecord, ts: str) -> str:
        method = str(getattr(record, "method", "") or "").upper()
        path = str(getattr(record, "path", "") or "")
        try:
            status = int(getattr(record, "status", 0) or 0)
        except (TypeError, ValueError):
            status = 0
        try:
            duration = float(getattr(record, "duration_ms", 0) or 0)
        except (TypeError, ValueError):
            duration = 0.0

        # 访问日志的级别前缀与状态码同色：404 虽然记在 INFO 级别，也显示为红色，
        # 避免出现「绿色 INFO + 红色 404」的视觉冲突。
        parts = [
            _level_cell(record, _status_code(status)),
            ts,
            _paint(f"{method:<{_METHOD_WIDTH}}", "\033[1m"),
            _paint(f"{status:>3}", _status_code(status)),
            _paint(f"{_fmt_duration(duration):>{_DURATION_WIDTH}}", _duration_code(duration)),
        ]
        client_ip = getattr(record, "client_ip", None)
        if client_ip:
            parts.append(_paint(f"{client_ip:<{_IP_WIDTH}}", "\033[2m"))
        ids = _request_ids(record)
        if ids:
            parts.append(_paint(ids, "\033[2m"))
        # 路径放行尾：定宽列在前，长路径只往右延展，状态码 / 耗时 / IP 永远对齐
        parts.append(path)
        return "  ".join(parts)

    def _app_line(self, record: logging.LogRecord, ts: str, message: str) -> str:
        logger_name = _paint(f"{record.name:<{_LOGGER_WIDTH}}", "\033[2m")
        level = _level_cell(record, _LEVEL_CODES.get(record.levelname, ""))
        return f"{level}  {ts}  {logger_name} {message}{_request_tail(record)}"


# ---------------------------------------------------------------- JSON 格式
class JsonFormatter(logging.Formatter):
    """一行一个 JSON；时间戳以 UTC-Z 归档，同时给出本地时区可读值。

    {"ts": "2026-11-28T10:45:00.123Z", "ts_local": "2026-11-28T18:45:00.123+08:00",
     "tz": "Asia/Shanghai", "level": ..., "logger": ..., "request_id": ..., "msg": ...}
    """

    def format(self, record: logging.LogRecord) -> str:
        data = {
            "ts": _iso_utc(record),
            "ts_local": _iso_local(record),
            "tz": str(_tzinfo() or ""),
            "level": record.levelname,
            "logger": record.name,
            "request_id": getattr(record, "request_id", "-"),
            "msg": _message(record),
            "lang": current_log_language(),
        }
        trace_id = getattr(record, "trace_id", None)
        if trace_id:
            data["trace_id"] = trace_id
        for key in _EXTRA_FIELDS:
            if hasattr(record, key):
                data[key] = getattr(record, key)
        if record.exc_info:
            data["exc"] = self.formatException(record.exc_info)
        return json.dumps(data, ensure_ascii=False)


# ---------------------------------------------------------------- 装配
def setup_logging(
    level: str = "INFO",
    fmt: str = "text",
    *,
    color: str = "auto",
    lang: str = "auto",
    timezone: str = "",
    time_mode: str = "local",
    reqid: str = "short",
) -> None:
    """配置根日志与 uvicorn 日志；可重复调用（幂等）。"""
    _config.update({
        "fmt": (fmt or "text").lower(),
        "color": color or "auto",
        "lang": (lang or "auto").lower(),
        "timezone": timezone or "",
        "time_mode": (time_mode or "local").lower(),
        "reqid": (reqid or "short").lower(),
    })

    use_color = _config["fmt"] != "json" and _resolve_color(_config["color"])
    _config["use_color"] = use_color
    if use_color:
        _enable_windows_vt()

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter() if _config["fmt"] == "json" else TextFormatter())
    handler.addFilter(RequestContextFilter())

    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level.upper())

    # uvicorn 自带的 handler 移除，改为向根日志冒泡，格式统一
    for name in ("uvicorn", "uvicorn.error"):
        lg = logging.getLogger(name)
        lg.handlers = []
        lg.propagate = True
    # 访问日志由 trace 中间件输出（带 request id / 耗时 / 真实 IP），关闭 uvicorn 自带的
    access = logging.getLogger("uvicorn.access")
    access.handlers = []
    access.propagate = False
    access.disabled = True

    # 第三方库降噪
    for noisy in ("httpx", "httpcore", "aiosqlite", "sqlalchemy.engine"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
