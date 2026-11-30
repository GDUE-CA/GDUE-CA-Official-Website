"""全局配置，从 .env 或环境变量读取。"""
import logging
import os
import secrets
from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger("gdueca.config")

# 项目版本号（全站唯一真值源）：升级版本只改这一处，
# 前端对应常量 app 端 lib/version.ts 的 APP_VERSION，两者必须保持一致。
PROJECT_VERSION = "v0.6.0"

# 已知的弱 / 示例 JWT 密钥：命中时自动生成随机密钥，禁止用于签名
_WEAK_JWT_SECRETS = {
    "",
    "dev-secret-change-me",
    "change-me-to-a-long-random-string",
    "secret",
    "changeme",
}
# 自动生成的 JWT 密钥持久化文件（权限 0600，已在 .gitignore 中忽略）
_JWT_SECRET_FILE = Path(".jwt_secret")

# 历史内置默认口令（明文 "admin"）的 bcrypt 哈希。
# 仅用于启动时 fail-closed 检测，禁止作为配置默认值使用。
DEFAULT_BREAK_GLASS_HASH = "$2b$12$N.xxjoNZt4mi2Trf4Bmq1e0l46NFNTf9.6CBFZGueUZhlWfFAvnYC"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # ---- 服务监听（python run.py 使用） ----
    # 留空 = 按环境自动选择（推荐）：
    #   dev  → "::"，IPv4 + IPv6 双栈全接口，手机 / 局域网其他机器可直接联调
    #   prod → "127.0.0.1"，只监听回环：公网 IPv4 / IPv6 在 TCP 层不可达，
    #          对外入口只能是 Nginx / Caddy 反代 + 域名
    # 显式赋值可覆盖；prod 下绑定非回环地址会被 run.py 拒绝（见 ALLOW_NONLOOPBACK_BIND）
    HOST: str = ""
    PORT: int = 8000

    # ---- 运行环境（仅 dev / prod 两个值） ----
    # dev：本地调试，跳过邮件投递——验证码仅写入服务端日志（不调用 SMTP/Graph、不真正发信）；
    # prod：默认值，走真实邮件通道，注册 / 找回密码必须完成邮箱验证。
    # 安全约束：仅后端读取，绝不通过任何 API 暴露给前端（防止绕过生产邮箱校验）。
    ENVIRONMENT: str = "prod"

    # ---- 数据库 ----
    DATABASE_URL: str = "sqlite+aiosqlite:///./assoc.db"

    # ---- JWT ----
    JWT_SECRET_KEY: str = Field(default="", alias="JWT_SECRET_KEY")
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_HOURS: int = 24

    # ---- 登录 Cookie ----
    # true / false / auto（auto = 按请求协议判断，HTTPS 下自动加 Secure）
    COOKIE_SECURE: str = "auto"
    # strict（默认，最安全）/ lax / none。
    # none 仅在跨站部署时使用，且必须同时保证 COOKIE_SECURE=true（浏览器强制 Secure）。
    COOKIE_SAMESITE: str = "strict"

    # ---- CORS / Host ----
    # 仅在前后端跨域部署时需要；推荐通过前端同源反代 /api，无需 CORS
    CORS_ORIGINS: str = "http://localhost:3000"
    ALLOWED_HOSTS: str = ""  # 逗号分隔；空则不校验

    # ---- 网络访问控制（GB/T 22239 访问控制 / 边界防护） ----
    # 管理员级账号（editor / admin / super_admin 及 Break-Glass）可信来源 IP 白名单；
    # 逗号分隔 IP / CIDR。默认空 = 不限制来源 IP（防爆破 / 指纹限流照常生效）；
    # 填入一个或多个条目后开启白名单模式：仅列表内来源可登录 / 使用管理员账号
    ADMIN_TRUSTED_IPS: str = ""
    # 可信反向代理（Nginx / Caddy / Next.js rewrites）；只有来自这些地址的
    # X-Forwarded-For 才会被采信，防止客户端伪造 IP 绕过内网限制
    TRUSTED_PROXIES: str = "127.0.0.1/32,::1/128"

    # ---- 日志 ----
    LOG_LEVEL: str = "INFO"
    # text：人读友好的单行文本；json：一行一个 JSON，便于日志系统采集
    LOG_FORMAT: str = "text"
    # ANSI 配色：auto（终端才上色，遵守 NO_COLOR）/ always / never；JSON 格式恒为无色
    LOG_COLOR: str = "auto"
    # 日志语言：auto（跟随机器系统语言，识别不到时用站点默认语言）/ zh / en；
    # 后台「系统设置 · 日志语言」优先级更高，可在不改环境变量的情况下切到中文 / English
    LOG_LANG: str = "auto"
    # 日志时间戳时区（IANA，如 Asia/Shanghai）；留空 = 站点默认时区 → Asia/Shanghai
    LOG_TIMEZONE: str = ""
    # 时间戳展示模式：local（默认，按站点时区显示并标注偏移，如 +08:00 CST）/ utc（显示 UTC-Z）
    # JSON 格式恒以 UTC-Z 归档，另附 ts_local 供本地阅读
    LOG_TIME_MODE: str = "local"
    # 文本模式 request id 展示：short（前 8 位，省宽度）/ full（完整 32 位，便于全链路 grep）
    LOG_REQUEST_ID: str = "short"

    # ---- API 文档（生产环境建议关闭，减少暴露面） ----
    ENABLE_API_DOCS: bool = False

    # ---- 全局限流（令牌桶，每 IP） ----
    RATE_LIMIT_PER_MIN: int = 120   # 每分钟补充令牌数
    RATE_LIMIT_BURST: int = 30      # 桶容量（允许的瞬时突发）

    # ---- Break-Glass 应急账号 ----
    # 不提供任何可用默认值：必须通过环境变量显式提供用户名与 bcrypt 哈希，
    # 且显式设置 SUPER_ADMIN_ENABLED=true 才会启用；默认状态为关闭。
    # 使用历史默认 hash（明文 admin）时启动直接 fail-closed，见 main._validate_break_glass_env。
    SUPER_ADMIN_USERNAME: str = ""
    SUPER_ADMIN_PASSWORD_HASH: str = ""
    SUPER_ADMIN_ENABLED: str = "false"

    # ---- 通用 KV 存储（防爆破计数/封禁/Break-Glass 会话） ----
    # 配置 redis://... 时使用 Redis（多 worker 共享）；留空使用进程内存兜底（仅单进程开发）
    REDIS_URL: str = ""

    # ---- IP 情报（后台访问统计的国家 / ASN） ----
    # 默认只用本地 GeoLite2/ip2region，不把访问者 IP 发往第三方；
    # 显式配置后请求 {IP_INFO_API_URL}/{ip}，查询失败自带本地降级（fail-open）。
    # 启用前必须在隐私政策中披露第三方名称与用途。
    IP_INFO_API_URL: str = ""

    # ---- SMTP 邮件（忘记密码验证码等；底层基础设施，与业务无关） ----
    # SMTP_HOST 留空 = 未配置邮件服务：发送方自行降级（验证码仅记录到服务端日志，仅限开发环境）
    SMTP_HOST: str = ""
    SMTP_PORT: int = 465
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""  # 授权码 / 密码
    SMTP_FROM: str = ""  # 发件人地址；留空时取 SMTP_USERNAME
    SMTP_FROM_NAME: str = "GDUE-CA"  # 发件人显示名
    # True = SSL 直连（465）；False = STARTTLS（587）
    SMTP_USE_SSL: bool = True

    # ---- 发信通道：smtp（默认）/ graph（Microsoft Graph sendMail，走 HTTPS 443） ----
    # graph 适用于 Exchange Online 停用 SMTP 基本认证、或云主机封禁出站 SMTP 端口的场景；
    # 需在 Entra ID 注册应用并授予 Mail.Send「应用程序权限」+ 管理员同意，
    # 强烈建议用 RBAC for Applications / Application Access Policy 限定只能以 GRAPH_SENDER 发信。
    MAIL_PROVIDER: str = "smtp"
    GRAPH_TENANT_ID: str = ""
    GRAPH_CLIENT_ID: str = ""
    GRAPH_CLIENT_SECRET: str = ""
    # 发件邮箱（Exchange Online 中真实存在的邮箱 / 共享邮箱）；留空时取 SMTP_FROM
    GRAPH_SENDER: str = ""
    # 邮箱验证码：有效期固定 5 分钟 + 单码最大验证尝试次数 + 同邮箱重发间隔（秒）
    EMAIL_CODE_TTL_SECONDS: int = 300
    EMAIL_CODE_MAX_ATTEMPTS: int = 5
    EMAIL_CODE_RESEND_INTERVAL_SECONDS: int = 60
    # 更换绑定邮箱验证码：有效期 15 分钟（需求规定）；尝试次数 / 重发间隔复用上面三项
    EMAIL_CHANGE_CODE_TTL_SECONDS: int = 900
    # V0.5.5 §4：站内邮件大附件保存期限（天）。到期定时任务只删除磁盘附件文件，
    # 邮件正文完整保留；邮件系统落地后将附件记录清理接入 maintenance 清理钩子
    MAIL_ATTACHMENT_RETENTION_DAYS: int = 7
    # 数据库写操作审计（db_traces / db_change_logs）保留期限（天），定时维护任务每小时清理
    DB_TRACE_RETENTION_DAYS: int = 30

    # ---- 内容翻译（DeepL）：CMS 内容只维护中 / 英两个版本，中文原文译英文、英文原文译中文 ----
    # 留空则不翻译（一律展示原文）；Free 版 key 以 ":fx" 结尾，自动走 api-free.deepl.com
    DEEPL_API_KEY: str = ""
    # 自定义接口地址（一般无需配置，留空按 key 类型自动选择）
    DEEPL_API_URL: str = ""

    # ---- 网页 AI 桌宠 ----
    # auto：dev 开启 / prod 关闭；true/false 显式覆盖。生产建议先 false，按需灰度。
    PET_WEB_ENABLED: str = "auto"
    # OpenAI-compatible 网关；留空走 mock，不产生费用
    PET_AI_PROVIDER: str = "deepseek"
    PET_AI_BASE_URL: str = ""
    PET_AI_API_KEY: str = ""
    PET_AI_MODEL: str = "deepseek-chat"
    PET_AI_TIMEOUT_SECONDS: int = 45
    # 普通登录用户额度（管理员 / 有 club_position 的社团成员不限额）
    PET_DAILY_REQUESTS: int = 20
    PET_DAILY_TOKENS: int = 30000
    # 平台全局日预算（估算 token），防止单个坏请求把账单打穿
    PET_GLOBAL_DAILY_TOKENS: int = 2_000_000
    # 保留原始聊天记录的天数；长期记忆单独保存
    PET_CHAT_RETENTION_DAYS: int = 120


    @property
    def break_glass_enabled(self) -> bool:
        return self.SUPER_ADMIN_ENABLED.strip().lower() == "true"

    @property
    def break_glass_uses_default_hash(self) -> bool:
        """是否仍在使用内置默认口令（明文 admin）的哈希。"""
        return self.SUPER_ADMIN_PASSWORD_HASH.strip() == DEFAULT_BREAK_GLASS_HASH

    @property
    def is_dev(self) -> bool:
        """是否开发环境（ENVIRONMENT=dev）：true 时跳过真实邮件投递。"""
        return self.ENVIRONMENT.strip().lower() == "dev"

    @property
    def pet_web_enabled(self) -> bool:
        """网页 AI 桌宠开关：auto=开发开、生产关；也可用 true/false 显式覆盖。"""
        value = self.PET_WEB_ENABLED.strip().lower()
        if value == "auto":
            return self.is_dev
        return value == "true"

    @property
    def bind_host(self) -> str:
        """实际监听地址：显式 HOST 优先，否则 dev 双栈全接口 / prod 仅回环。"""
        explicit = self.HOST.strip()
        if explicit:
            return explicit
        return "::" if self.is_dev else "127.0.0.1"

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip() and o.strip() != "*"]

    @property
    def allowed_hosts_list(self) -> list[str]:
        return [h.strip() for h in self.ALLOWED_HOSTS.split(",") if h.strip()]

    @property
    def admin_trusted_ips_list(self) -> list[str]:
        return [n.strip() for n in self.ADMIN_TRUSTED_IPS.split(",") if n.strip()]

    @property
    def trusted_proxies_list(self) -> list[str]:
        return [n.strip() for n in self.TRUSTED_PROXIES.split(",") if n.strip()]


def _ensure_jwt_secret(settings: Settings) -> None:
    """弱 / 缺省 JWT 密钥 → 读取或生成持久化随机密钥，避免 token 被伪造。"""
    if settings.JWT_SECRET_KEY not in _WEAK_JWT_SECRETS and len(settings.JWT_SECRET_KEY) >= 32:
        return
    if _JWT_SECRET_FILE.exists():
        settings.JWT_SECRET_KEY = _JWT_SECRET_FILE.read_text(encoding="utf-8").strip()
        return
    key = secrets.token_urlsafe(64)
    _JWT_SECRET_FILE.write_text(key, encoding="utf-8")
    os.chmod(_JWT_SECRET_FILE, 0o600)
    settings.JWT_SECRET_KEY = key
    logger.warning("JWT_SECRET_KEY 未配置或强度不足，已生成随机密钥并保存到 %s", _JWT_SECRET_FILE)


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    # 首次加载配置时即初始化统一日志，保证启动阶段（含下面的密钥告警）也是统一格式
    from app.core.log import setup_logging
    setup_logging(
        settings.LOG_LEVEL,
        settings.LOG_FORMAT,
        color=settings.LOG_COLOR,
        lang=settings.LOG_LANG,
        timezone=settings.LOG_TIMEZONE,
        time_mode=settings.LOG_TIME_MODE,
        reqid=settings.LOG_REQUEST_ID,
    )
    _ensure_jwt_secret(settings)
    return settings
