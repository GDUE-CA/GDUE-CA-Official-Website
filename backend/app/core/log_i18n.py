"""日志文案双语对照表（中文模板 ⇄ English template）。

设计约定
    - 键必须是**代码里原样写的日志模板**（含 %s / %d / %r 占位符），不做模糊匹配；
      因此占位符顺序、数量在两种语言里必须严格一致，否则格式化会失败。
    - 只收录「日志文案」，不收录审计/接口返回文案（那些走前端 i18n）。
    - 新增中文日志时，必须同时在本表登记英文；`backend/scripts/check_log_i18n.py`
      会扫描全部 logger 调用并校验覆盖率，漏登记直接失败。

为什么不放在调用点写双语字面量
    日志点只有一行，模板集中在本表才能保证：语言切换、文案校对、覆盖率检查
    都只改一处；调用点保持 `logger.info("中文模板", args...)` 原样不变。
"""
from __future__ import annotations

# (中文, English)；同一对占位符顺序必须一致
_PAIRS: list[tuple[str, str]] = [
    # ---------- app/main.py：启动 / 拓扑 / 环境校验 ----------
    (
        "运行环境 = dev：注册 / 找回密码 / 二次验证等验证码将跳过邮件投递，"
        "仅记录到服务端日志（严禁用于生产部署）。",
        "Runtime = dev: verification codes for signup / password reset / 2FA skip real "
        "delivery and are written to server logs only (never use in production).",
    ),
    (
        "邮件通道未配置（provider=%s）：注册验证码 / 报名审核通知 / Bug 反馈回执邮件均无法投递",
        "Mail channel not configured (provider=%s): signup codes / review notices / bug report "
        "receipts cannot be delivered",
    ),
    (
        "  → 请在 backend/.env 补齐 SMTP_HOST / SMTP_PORT / SMTP_USERNAME / "
        "SMTP_PASSWORD / SMTP_FROM",
        "  → Fill in SMTP_HOST / SMTP_PORT / SMTP_USERNAME / SMTP_PASSWORD / SMTP_FROM in backend/.env",
    ),
    (
        "  → 或改用 MAIL_PROVIDER=graph 并配置 GRAPH_* 凭据；改完重启后端",
        "  → Or use MAIL_PROVIDER=graph with GRAPH_* credentials, then restart the backend",
    ),
    (
        "邮件附件清理失败：%s",
        "Failed to clean up mail attachments: %s",
    ),
    (
        "定时任务：已清理 %d 个超期邮件附件（保存期 %d 天）",
        "Maintenance: removed %d expired mail attachments (retention %d days)",
    ),
    (
        "定时任务：已归档 %d 条过期审计到 exports/audit/",
        "Maintenance: archived %d expired audit records to exports/audit/",
    ),
    (
        "定时任务：已清理 %d 条超过 %d 天的数据库写操作审计",
        "Maintenance: purged %d database write audits older than %d days",
    ),
    (
        "定时任务：已物理删除 %d 个超期软删除活动",
        "Maintenance: hard-deleted %d expired soft-deleted activities",
    ),
    (
        "定时任务：已物理删除 %d 个超期软删除账号",
        "Maintenance: hard-deleted %d expired soft-deleted accounts",
    ),
    (
        "定时任务：已物理删除 %d 个超期软删除主题",
        "Maintenance: hard-deleted %d expired soft-deleted themes",
    ),
    (
        "定时任务：已自动归档 %d 个过期活动",
        "Maintenance: auto-archived %d expired activities",
    ),
    (
        "定时维护任务执行失败",
        "Scheduled maintenance task failed",
    ),
    (
        "KV 清扫任务执行失败",
        "KV sweep task failed",
    ),
    (
        "FATAL: 检测到 WEB_CONCURRENCY=%d，但拓扑不满足多实例要求：%s",
        "FATAL: WEB_CONCURRENCY=%d but the topology does not support multiple instances: %s",
    ),
    (
        "FATAL: Break-Glass credentials are unsafe. Cannot start server. "
        "Please configure SUPER_ADMIN_* environment variables. (%s)",
        "FATAL: Break-Glass 凭据不安全，拒绝启动服务。"
        "请配置 SUPER_ADMIN_* 环境变量。（%s）",
    ),
    (
        "Break-Glass 应急账号未启用（SUPER_ADMIN_ENABLED 未显式设为 true）。",
        "Break-Glass emergency account disabled (SUPER_ADMIN_ENABLED is not explicitly true).",
    ),
    (
        "FATAL: ENVIRONMENT 仅支持 'dev' / 'prod'，当前为 %r。请修正后重启。",
        "FATAL: ENVIRONMENT only accepts 'dev' / 'prod', got %r. Fix it and restart.",
    ),
    (
        "FATAL: COOKIE_SAMESITE 仅支持 strict / lax / none，当前为 %r",
        "FATAL: COOKIE_SAMESITE only accepts strict / lax / none, got %r",
    ),
    (
        "FATAL: SameSite=None 的 Cookie 必须带 Secure，禁止 COOKIE_SECURE=false",
        "FATAL: SameSite=None cookies require Secure; COOKIE_SECURE=false is not allowed",
    ),
    (
        "FATAL: 检测到 ENVIRONMENT=dev 且 COOKIE_SECURE=true（生产特征），"
        "禁止在生产环境跳过邮箱验证。请将 ENVIRONMENT 设为 prod。",
        "FATAL: ENVIRONMENT=dev together with COOKIE_SECURE=true looks like production; "
        "email verification must not be skipped there. Set ENVIRONMENT=prod.",
    ),
    (
        "数据库 schema 版本=%s，期望=%s；请执行 ./migrate.sh 升级后再启动",
        "Database schema version=%s, expected=%s; run ./migrate.sh before starting",
    ),
    (
        "数据库 schema 已由 Alembic 管理（%s），启动期跳过 DDL",
        "Database schema managed by Alembic (%s); skipping DDL at startup",
    ),
    (
        "开发模式：数据库未纳入 Alembic，使用兼容引导（生产会拒绝启动）",
        "Dev mode: database is not under Alembic; using compatibility bootstrap "
        "(production refuses to start)",
    ),
    (
        "检测到存量数据库（%d 个账号），系统初始化状态置为已完成",
        "Existing database detected (%d accounts); marking initialization as completed",
    ),
    (
        "已迁移 %d 条旧版 IP 黑名单条目到 ip_rules 表",
        "Migrated %d legacy IP blacklist entries into ip_rules",
    ),
    (
        "已将 %d 个既有后台账号标记为已实名",
        "Marked %d existing admin accounts as real-name verified",
    ),
    (
        "已 seed %d 条内置安全问题预设题库",
        "Seeded %d built-in security questions",
    ),
    (
        "已 seed %d 个内置意向部门选项",
        "Seeded %d built-in department options",
    ),
    (
        "已 seed 默认首页 Hero 主题配置",
        "Seeded the default home Hero theme",
    ),
    (
        "已 seed 默认站点内容配置",
        "Seeded the default site content configuration",
    ),
    (
        "已清理 site_config 中重复的 about.contacts",
        "Removed duplicated about.contacts from site_config",
    ),
    # ---------- api/*：验证码与邮件投递 ----------
    (
        "注册验证码发送失败（SMTP未配置或投递失败）邮箱=%s",
        "Failed to send signup verification code (SMTP not configured or delivery failed) email=%s",
    ),
    (
        "登录二次验证跳过：邮件通道未配置，验证码无法投递（账号=%s）",
        "2FA skipped: mail channel not configured, code cannot be delivered (account=%s)",
    ),
    (
        "忘记密码验证码未成功投递（SMTP未配置或失败，仅限开发环境排查）邮箱=%s 验证码=%s",
        "Password reset code not delivered (SMTP missing or failed; dev diagnostics only) "
        "email=%s code=%s",
    ),
    (
        "Bug 反馈回执邮件未成功投递（仅限开发环境排查）邮箱=%s",
        "Bug report receipt mail not delivered (dev diagnostics only) email=%s",
    ),
    (
        "Bug 工单状态邮件未成功投递（仅限开发环境排查）邮箱=%s",
        "Bug ticket status mail not delivered (dev diagnostics only) email=%s",
    ),
    (
        "社团报名验证码发送失败（SMTP未配置或投递失败）邮箱=%s",
        "Failed to send club application code (SMTP not configured or delivery failed) email=%s",
    ),
    (
        "社团报名审核结果邮件未成功投递（仅限开发环境排查）邮箱=%s",
        "Club application review mail not delivered (dev diagnostics only) email=%s",
    ),
    (
        "更换绑定邮箱验证码未成功投递（SMTP未配置或失败，仅限开发环境排查）邮箱=%s 验证码=%s",
        "Email change code not delivered (SMTP missing or failed; dev diagnostics only) "
        "email=%s code=%s",
    ),
    (
        "审核结果邮件未成功投递（SMTP未配置或失败，仅限开发环境排查）邮箱=%s 主题=%s 正文=%s",
        "Review result mail not delivered (SMTP missing or failed; dev diagnostics only) "
        "email=%s subject=%s body=%s",
    ),
    # ---------- core ----------
    (
        "JWT_SECRET_KEY 未配置或强度不足，已生成随机密钥并保存到 %s",
        "JWT_SECRET_KEY missing or too weak; generated a random key and saved it to %s",
    ),
    (
        "CSRF 校验失败：%s",
        "CSRF validation failed: %s",
    ),
    (
        "参数校验失败：%s %s trace=%s errors=%s",
        "Request validation failed: %s %s trace=%s errors=%s",
    ),
    (
        "未捕获异常：%s %s req=%s",
        "Unhandled exception: %s %s req=%s",
    ),
    (
        "刷新 IP 规则 / 域名白名单缓存失败，沿用旧缓存",
        "Failed to refresh IP rule / domain allowlist cache; keeping the previous cache",
    ),
    (
        "重置后清理上传文件失败：%s",
        "Failed to clean uploads after reset: %s",
    ),
    (
        "重建上传目录失败：%s",
        "Failed to recreate upload directories: %s",
    ),
    (
        "系统重置前置备份完成：%s（task=%s）",
        "System reset pre-backup completed: %s (task=%s)",
    ),
    (
        "清理 Break-Glass KV 会话失败（task=%s）",
        "Failed to clear Break-Glass KV sessions (task=%s)",
    ),
    (
        "系统重置完成（task=%s）：%s",
        "System reset completed (task=%s): %s",
    ),
    (
        "系统重置失败（task=%s）",
        "System reset failed (task=%s)",
    ),
    # ---------- db/schema_ops ----------
    (
        "整表重建 %s 前已备份到 %s",
        "Backed up %s to %s before rebuilding the table",
    ),
    (
        "users 重建迁移：未能定位 student_id NOT NULL 定义，跳过",
        "users rebuild: student_id NOT NULL definition not found, skipped",
    ),
    (
        "users.student_id 已迁移为可空（整表重建，%d 列）",
        "users.student_id migrated to nullable (table rebuilt, %d columns)",
    ),
    (
        "club_apply_records 重建迁移：未能定位 user_id NOT NULL 定义，跳过",
        "club_apply_records rebuild: user_id NOT NULL definition not found, skipped",
    ),
    (
        "club_apply_records.user_id 已迁移为可空（整表重建，%d 列）",
        "club_apply_records.user_id migrated to nullable (table rebuilt, %d columns)",
    ),
    (
        "audit_logs 已拆分 request_id（历史 trace_id 迁入 request_id）",
        "audit_logs split request_id (legacy trace_id moved into request_id)",
    ),
    (
        "已重命名 %s.%s → %s",
        "Renamed %s.%s → %s",
    ),
    (
        "评论旧枚举 status 已回填至 is_deleted/is_hidden",
        "Legacy comment status enum backfilled into is_deleted/is_hidden",
    ),
    (
        "补列 %s.%s：唯一约束未自动补建，请手动处理",
        "Column %s.%s added: unique constraint not created automatically, please fix manually",
    ),
    (
        "已按模型补齐缺失列：%s",
        "Added missing columns from models: %s",
    ),
    (
        "已为 %d 条社团报名补发回执码",
        "Issued receipt codes for %d club applications",
    ),
    # ---------- integrations ----------
    (
        "后台任务 %s 更新时记录不存在",
        "Background task %s not found while updating",
    ),
    (
        "后台任务协程未捕获异常",
        "Background task coroutine raised an unhandled exception",
    ),
    (
        "已将 %d 条中断的后台任务标记为失败",
        "Marked %d interrupted background tasks as failed",
    ),
    (
        "数据库导出完成：%s（%d 字节，task=%s）",
        "Database export finished: %s (%d bytes, task=%s)",
    ),
    (
        "数据库导出失败（task=%s）",
        "Database export failed (task=%s)",
    ),
    (
        "ip_intel | 风控接口限流（HTTP %s），熔断 %ss",
        "ip_intel | risk API rate-limited (HTTP %s), circuit open for %ss",
    ),
    (
        "ip_intel | 查询失败 ip=%s err=%s",
        "ip_intel | lookup failed ip=%s err=%s",
    ),
    (
        "GeoLite2 不可用（%s），本地英文属地将不显示",
        "GeoLite2 unavailable (%s); English locality names will be hidden",
    ),
    (
        "KV 存储已连接 Redis（防爆破/封禁/应急会话共享）",
        "KV store connected to Redis (brute-force counters / bans / emergency sessions shared)",
    ),
    (
        "REDIS_URL 未配置，防爆破计数/封禁/Break-Glass 会话使用进程内存兜底"
        "（仅单进程开发可用；多 worker 部署不共享，重启即丢失）",
        "REDIS_URL not set; brute-force counters / bans / Break-Glass sessions fall back to "
        "process memory (single-process dev only; not shared across workers, lost on restart)",
    ),
    (
        "开发环境跳过邮件发送（ENVIRONMENT=dev）收件人=%s 主题=%s\n%s",
        "Dev mode: mail delivery skipped (ENVIRONMENT=dev) to=%s subject=%s\n%s",
    ),
    (
        "邮件通道未配置（provider=%s），邮件未发送（收件人=%s 主题=%s）",
        "Mail channel not configured (provider=%s); mail not sent (to=%s subject=%s)",
    ),
    (
        "邮件已提交（provider=%s 收件人=%s 主题=%s）",
        "Mail submitted (provider=%s to=%s subject=%s)",
    ),
    (
        "邮件发送失败（provider=%s 收件人=%s 主题=%s）：%s",
        "Mail delivery failed (provider=%s to=%s subject=%s): %s",
    ),
    (
        "邮件发送超时（provider=%s 收件人=%s 主题=%s，>%ss）",
        "Mail delivery timed out (provider=%s to=%s subject=%s, >%ss)",
    ),
    (
        "邮件发送失败（provider=%s 收件人=%s 主题=%s）",
        "Mail delivery failed (provider=%s to=%s subject=%s)",
    ),
    # ---------- utils ----------
    (
        "未配置 DEEPL_API_KEY，内容翻译已停用（展示原文）",
        "DEEPL_API_KEY not configured; content translation disabled (showing original text)",
    ),
    (
        "DeepL 翻译失败，展示原文：%s",
        "DeepL translation failed; showing original text: %s",
    ),
    # ---------- core/log.py 自身 ----------
    (
        "日志语言 / 时区上下文初始化失败，沿用默认值",
        "Failed to initialize the log language / timezone context; using defaults",
    ),
]

# 双向索引：zh→en 用于英文模式，en→zh 用于中文模式
_ZH_TO_EN: dict[str, str] = {}
_EN_TO_ZH: dict[str, str] = {}
for _zh, _en in _PAIRS:
    if _zh != _en:
        _ZH_TO_EN[_zh] = _en
        _EN_TO_ZH.setdefault(_en, _zh)


def translate(template: str, lang: str) -> str:
    """把日志模板本地化成指定语言；无对照条目时原样返回。"""
    if lang == "en":
        return _ZH_TO_EN.get(template, template)
    if lang == "zh":
        return _EN_TO_ZH.get(template, template)
    return template


def covered_templates() -> tuple[dict[str, str], dict[str, str]]:
    """供覆盖率检查脚本使用：返回 (zh→en, en→zh) 两个字典。"""
    return _ZH_TO_EN, _EN_TO_ZH
