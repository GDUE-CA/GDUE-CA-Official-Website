"""FastAPI 入口：应用创建、路由注册、安全中间件、启动时初始化超级管理员。"""
import asyncio
import faulthandler
import logging
import os
import shutil
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import delete as sa_delete
from sqlalchemy import func, select

from app.api import account, activities, activity_categories, admin_stats, announcements, audit, auth, auth_admin, auth_sessions, background_tasks, badges, blog, bug_report, club_apply, comments, content, db_maintenance, email_change, friends, geo, hero, i18n_public, health, memos, media, members, notifications, oauth, private_files, projects, query, realname, recovery_codes, recovery_review, recruitment, recycle, register, reports, roles, school_verify, security, security_questions, site, sso, stats, sys_data, system, system_init, system_reset, tags, themes, translations, users, version, pet
from app.core.config import PROJECT_VERSION, get_settings
from app.core.csrf import CSRF_HEADER, csrf_middleware
from app.core.exceptions import register_exception_handlers
from app.core.log import setup_logging
from app.core.middleware import (
    ip_rules_middleware,
    rate_limit_middleware,
    security_headers_middleware,
)
from app.core.security import Role
from app.core.trace import REQUEST_ID_HEADER, TRACE_HEADER, trace_middleware
from app.api.recycle import RETENTION_DAYS, _purge_user
from app.core.admin_gate import admin_gate_middleware
from app.db.models import (
    Activity,
    ActivityEnrol,
    ActivityStatus,
    Base,
    ClubDepartment,
    CustomRole,
    HeroConfig,
    IpRule,
    IpRuleType,
    SiteConfig,
    SystemSetting,
    Theme,
    ThemeLayout,
    User,
)
from app.db.schema_ops import (  # noqa: F401  保留历史导入路径供测试/迁移使用
    _add_column_sql,
    _add_missing_model_columns,
    _backup_sqlite_before_rebuild,
    _backfill_club_apply_receipts,
    _default_sql,
    _migrate_columns,
    _rebuild_club_apply_user_id_nullable,
    _rebuild_users_student_id_nullable,
    _split_audit_request_id,
)
from app.db.session import async_session, engine
from app.utils.receipt import gen_receipt_code

settings = get_settings()
# 统一日志格式（含 traceId）：get_settings() 首次加载时已初始化；
# 以 `uvicorn app.main:app` / gunicorn 启动时 uvicorn 会先套用自己的日志配置，这里再覆盖一次
setup_logging(
    settings.LOG_LEVEL,
    settings.LOG_FORMAT,
    color=settings.LOG_COLOR,
    lang=settings.LOG_LANG,
    timezone=settings.LOG_TIMEZONE,
    time_mode=settings.LOG_TIME_MODE,
    reqid=settings.LOG_REQUEST_ID,
)
# V0.6.0 Issue11：段错误/致命信号时把全部线程栈转储到 stderr（低配 VPS 排查卡死/崩溃必备）
faulthandler.enable()
logger = logging.getLogger("gdueca")

# Alembic 基线 revision；数据库处于该版本时启动期不再执行任何 DDL。
SCHEMA_REVISION = "0011"


async def _schema_at_head(conn) -> bool:
    """只读检查 schema 是否由 Alembic 管理且处于最新版本。"""
    from sqlalchemy import exc, text

    try:
        version = (await conn.execute(text("SELECT version_num FROM alembic_version"))).scalar_one_or_none()
    except (exc.OperationalError, exc.ProgrammingError):
        return False
    if version != SCHEMA_REVISION:
        if version is not None:
            logger.warning(
                "数据库 schema 版本=%s，期望=%s；请执行 ./migrate.sh 升级后再启动",
                version, SCHEMA_REVISION,
            )
        return False
    return True


async def _init_db():
    async with engine.begin() as conn:
        if await _schema_at_head(conn):
            logger.info("数据库 schema 已由 Alembic 管理（%s），启动期跳过 DDL", SCHEMA_REVISION)
        elif settings.is_dev:
            # 仅开发/测试允许兼容引导；生产必须走 Alembic（见下方 fail-closed 分支）。
            logger.warning("开发模式：数据库未纳入 Alembic，使用兼容引导（生产会拒绝启动）")
            await conn.run_sync(Base.metadata.create_all)
            await _rebuild_users_student_id_nullable(conn)
            await _rebuild_club_apply_user_id_nullable(conn)
            await _migrate_columns(conn)
            await _add_missing_model_columns(conn)
        else:
            raise SystemExit(
                f"数据库 schema 未处于 Alembic head（期望 {SCHEMA_REVISION}）。"
                "请先执行 ./migrate.sh（或 docker/entrypoint.sh 已自动执行）完成迁移后再启动；"
                "启动期禁止执行写 DDL。"
            )

    # 预置系统设置记录
    async with async_session() as s:
        rec = await s.get(SystemSetting, 1)
        if not rec:
            rec = SystemSetting(id=1)
            s.add(rec)

        # 系统初始化状态判定（Break-Glass 体系）：
        # - 存量库（users 表已有任意账号，含软删回收站中的账号）→ 视为已完成初始化；
        # - 全新库 → 保持 false，仅 Break-Glass 可登录，通过后台初始化向导完成初始化。
        # 初始化完成后向导永久隐藏（后台不提供重置开关，仅允许手动改库）。
        if not rec.system_initialized:
            user_count = (await s.execute(select(func.count()).select_from(User))).scalar_one()
            if user_count > 0:
                rec.system_initialized = True
                logger.info("检测到存量数据库（%d 个账号），系统初始化状态置为已完成", user_count)
        await s.commit()

        # 迁移旧 SystemSetting.ip_blacklist JSON 条目为永久 ip_rules（blacklist）
        legacy = (await s.execute(
            select(SystemSetting).where(SystemSetting.id == 1)
        )).scalar_one_or_none()
        if legacy and legacy.ip_blacklist:
            existing_rules = set((r.type, r.rule) for r in (
                await s.execute(select(IpRule))
            ).scalars().all())
            migrated = 0
            for ip_entry in legacy.ip_blacklist:
                key = (IpRuleType.BLACKLIST, ip_entry)
                if key in existing_rules:
                    continue
                s.add(IpRule(
                    type=IpRuleType.BLACKLIST,
                    rule=ip_entry,
                    reason="从旧版 IP 黑名单迁移",
                    created_by=None,
                ))
                migrated += 1
            if migrated:
                logger.info("已迁移 %d 条旧版 IP 黑名单条目到 ip_rules 表", migrated)

        # Phase 6 一次性迁移：既有后台账号（super_admin/admin/editor）视为已实名
        # （由超管创建且已登记学号/真名/手机号）；第三方注册的 member 账号需走实名审核
        unverified = (await s.execute(
            select(User).where(
                User.role.in_([Role.SUPER_ADMIN, Role.ADMIN, Role.EDITOR]),
                User.realname_verified.is_(False),
            )
        )).scalars().all()
        for u in unverified:
            u.realname_verified = True
        if unverified:
            logger.info("已将 %d 个既有后台账号标记为已实名", len(unverified))

        # 预置内置主题（default / apple）：key 不存在才插入，管理员后续修改不被覆盖
        # Apple 主题只调整圆角；深色背景统一跟随全局 sky 蓝，不再写死近黑灰。
        builtin_themes = [
            dict(key="default", name="默认主题", layout=ThemeLayout.MICROSOFT,
                 css_vars={}, dark_vars=None, sort_order=0),
            dict(key="apple", name="Apple 主题", layout=ThemeLayout.APPLE,
                 css_vars={"--radius": "1rem"},
                 dark_vars=None, sort_order=10),
        ]
        for spec in builtin_themes:
            exists = (await s.execute(
                select(Theme).where(Theme.key == spec["key"])
            )).scalar_one_or_none()
            if not exists:
                s.add(Theme(**spec))
            elif spec["key"] == "apple" and exists.dark_vars == {
                "--background": "240 6% 5%"
            }:
                # 一次性迁移旧种子：清掉近黑背景，让 .dark 的 sky 蓝底生效
                exists.dark_vars = None
        await s.commit()

        # V0.5.8 预置安全问题题库：仅当表为空时 seed 10 条内置题（key 幂等，管理员后续修改不被覆盖）
        from app.core.security_questions import BUILTIN_PRESET_QUESTIONS
        from app.db.models import SecurityPresetQuestion
        preset_count = (await s.execute(
            select(func.count()).select_from(SecurityPresetQuestion)
        )).scalar_one()
        if preset_count == 0:
            for idx, item in enumerate(BUILTIN_PRESET_QUESTIONS):
                s.add(SecurityPresetQuestion(
                    key=item["key"],
                    question_zh=item["zh"],
                    question_en=item["en"],
                    enabled=True,
                    sort_order=idx,
                ))
            logger.info("已 seed %d 条内置安全问题预设题库", len(BUILTIN_PRESET_QUESTIONS))
        await s.commit()

        # V0.6.0 Issue6 预置意向部门选项：仅当表为空时 seed 5 个内置部门
        # （管理员后台可增删改；历史报名存文本快照不受后续改名/删除影响）
        dept_count = (await s.execute(
            select(func.count()).select_from(ClubDepartment)
        )).scalar_one()
        if dept_count == 0:
            builtin_departments = [
                dict(name_zh="活动部", name_en="Events Department", sort_order=0),
                dict(name_zh="办公部", name_en="Office", sort_order=1),
                dict(name_zh="联络部", name_en="Liaison Department", sort_order=2),
                dict(name_zh="宣传部", name_en="Publicity Department", sort_order=3),
                dict(name_zh="财务部", name_en="Finance Department", sort_order=4),
            ]
            for spec in builtin_departments:
                s.add(ClubDepartment(enabled=True, **spec))
            logger.info("已 seed %d 个内置意向部门选项", len(builtin_departments))
        await s.commit()

        # V0.6.1 需求3 预置首页 Hero 默认主题：仅当表中无记录（全新部署）时写入 Seed，
        # 已有配置直接跳过，绝不覆盖管理员已配置好的首页。
        hero_count = (await s.execute(
            select(func.count()).select_from(HeroConfig)
        )).scalar_one()
        if hero_count == 0:
            from app.api.hero import DEFAULT_HERO_SEED
            s.add(HeroConfig(id=1, **DEFAULT_HERO_SEED))
            logger.info("已 seed 默认首页 Hero 主题配置")
        await s.commit()

        # 全站可运营内容：仅当 site_config 为空时写入默认品牌 / 页脚 / 关于页，
        # 管理员后续在后台修改的内容绝不被重启覆盖。
        site_count = (await s.execute(
            select(func.count()).select_from(SiteConfig)
        )).scalar_one()
        if site_count == 0:
            from app.api.site import DEFAULT_SITE_CONFIG
            s.add(SiteConfig(id=1, data=DEFAULT_SITE_CONFIG))
            logger.info("已 seed 默认站点内容配置")
        await s.commit()

        # 一次性清理 legacy about.contacts：联系方式统一由 footer 派生，
        # 避免同一邮箱 / GitHub / 地址在库里存两份、后台改一处另一处不跟。
        site_row = await s.get(SiteConfig, 1)
        if site_row and isinstance(site_row.data, dict):
            about = site_row.data.get("about")
            if isinstance(about, dict) and "contacts" in about:
                clean_about = dict(about)
                clean_about.pop("contacts", None)
                clean_data = dict(site_row.data)
                clean_data["about"] = clean_about
                site_row.data = clean_data
                await s.commit()
                logger.info("已清理 site_config 中重复的 about.contacts")

        # V0.6.3 需求7 预置 4 个内置角色行：按 builtin_key 不存在才插入，
        # 管理员后续在角色矩阵中的修改不被覆盖。super_admin 恒全模块 view+manage
        # （与 has_permission 短路语义一致），其余角色取代码默认矩阵 ROLE_DEFAULTS。
        from app.core.permissions import PERMISSION_MODULES, ROLE_DEFAULTS
        for role in Role:
            exists = (await s.execute(
                select(CustomRole).where(CustomRole.builtin_key == role.value)
            )).scalar_one_or_none()
            if exists:
                continue
            if role == Role.SUPER_ADMIN:
                perms = {m: ["view", "manage"] for m in PERMISSION_MODULES}
            else:
                perms = {
                    m: sorted(actions)
                    for m, per_role in ROLE_DEFAULTS.items()
                    if (actions := per_role.get(role))
                }
            s.add(CustomRole(
                name=f"builtin:{role.value}",
                builtin_key=role.value,
                description=None,
                permissions=perms,
            ))
        await s.commit()


# ---------- 全局定时任务（P0，每小时） ----------
def _cleanup_expired_mail_attachments() -> int:
    """V0.5.5 §4：站内邮件大附件 7 天生命周期清理（只删磁盘文件，邮件正文不动）。

    扫描 uploads/mail-attachments/ 全部文件，mtime 超过 MAIL_ATTACHMENT_RETENTION_DAYS
    的直接删除；附件下载链接随文件删除而失效。目录不存在时为 no-op
    （邮件收发系统落地前无附件可清理，本钩子先行占位）。
    """
    from app.core.config import get_settings
    retention_days = get_settings().MAIL_ATTACHMENT_RETENTION_DAYS
    attachment_dir = Path("uploads/mail-attachments")
    if not attachment_dir.is_dir():
        return 0
    cutoff = time.time() - retention_days * 86400
    removed = 0
    for f in attachment_dir.rglob("*"):
        try:
            if f.is_file() and f.stat().st_mtime < cutoff:
                f.unlink(missing_ok=True)
                removed += 1
        except OSError:
            logger.warning("邮件附件清理失败：%s", f)
    if removed:
        logger.info("定时任务：已清理 %d 个超期邮件附件（保存期 %d 天）", removed, retention_days)
    return removed


async def _run_maintenance() -> None:
    """①软删除超期（30 天）记录物理清除；②自动归档开关开启时归档过期活动；
    ③邮件大附件超期磁盘清理（V0.5.5 §4）；④数据库写操作审计超过保留期清理。"""
    from app.core import db_trace
    from app.core.config import get_settings

    _cleanup_expired_mail_attachments()
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    threshold = now - timedelta(days=RETENTION_DAYS)
    async with async_session() as s:
        # 0) 写操作审计保留期清理（审计表自身不产生审计）
        trace_days = get_settings().DB_TRACE_RETENTION_DAYS
        trace_before = now - timedelta(days=trace_days)
        exported = await db_trace.export_before_purge(s, trace_before)
        if exported:
            logger.info("定时任务：已归档 %d 条过期审计到 exports/audit/", exported)
        purged_traces = await db_trace.purge_expired(s, trace_before)
        if purged_traces:
            logger.info("定时任务：已清理 %d 条超过 %d 天的数据库写操作审计", purged_traces, trace_days)
        # 1) 已取消（软删）的报名记录超期清除
        await s.execute(sa_delete(ActivityEnrol).where(
            ActivityEnrol.is_deleted.is_(True), ActivityEnrol.created_at < threshold))
        # 2) 软删活动超期物理清除（连同其报名记录）
        expired_activities = (await s.execute(
            select(Activity.id).where(
                Activity.is_deleted.is_(True), Activity.deleted_at < threshold)
        )).scalars().all()
        if expired_activities:
            await s.execute(sa_delete(ActivityEnrol).where(
                ActivityEnrol.activity_id.in_(expired_activities)))
            await s.execute(sa_delete(Activity).where(Activity.id.in_(expired_activities)))
            logger.info("定时任务：已物理删除 %d 个超期软删除活动", len(expired_activities))
        # 3) 软删账号超期物理清除（历史报名统计通过活动侧数据保留）
        expired_users = (await s.execute(
            select(User.id).where(User.is_deleted.is_(True), User.deleted_at < threshold)
        )).scalars().all()
        for uid in expired_users:
            await _purge_user(s, uid)
        if expired_users:
            logger.info("定时任务：已物理删除 %d 个超期软删除账号", len(expired_users))
        # 4) 软删主题超期物理清除
        purged_themes = await s.execute(sa_delete(Theme).where(
            Theme.is_deleted.is_(True), Theme.deleted_at < threshold))
        if purged_themes.rowcount:
            logger.info("定时任务：已物理删除 %d 个超期软删除主题", purged_themes.rowcount)
        # 5) 活动自动归档（可配置开关，默认关）：end_at 已过 → archived
        setting = await s.get(SystemSetting, 1)
        if setting and setting.auto_archive_events:
            result = await s.execute(
                select(Activity).where(
                    Activity.is_deleted.is_(False),
                    Activity.status.in_([
                        ActivityStatus.PUBLISHED,
                        ActivityStatus.REGISTRATION_OPEN,
                        ActivityStatus.ENDED,
                    ]),
                    Activity.end_at.is_not(None),
                    Activity.end_at < now,
                )
            )
            auto_archived = 0
            for a in result.scalars():
                a.status = ActivityStatus.ARCHIVED
                auto_archived += 1
            if auto_archived:
                logger.info("定时任务：已自动归档 %d 个过期活动", auto_archived)
        await s.commit()


async def _maintenance_loop() -> None:
    """每小时执行一次维护任务；异常不中断循环。"""
    while True:
        try:
            await _run_maintenance()
        except Exception:
            logger.exception("定时维护任务执行失败")
        await asyncio.sleep(3600)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 部署拓扑断言：进程内限流 / 定时任务 / KV 兜底只支持单进程，
    # 把隐含前提变成显式约束，防止有人加 --workers 后静默破坏限流。
    _validate_topology()
    # Break-Glass 启动硬性校验：凭据只允许来自环境变量，缺失/非法直接崩溃退出
    _validate_break_glass_env()
    # V0.6.3：运行环境校验 —— ENVIRONMENT=dev 时跳过真实邮件投递（验证码仅记日志），
    # 并拦截「生产部署误开 dev」的高危配置
    _validate_environment()
    # V0.5.9：SMTP / 邮件通道环境变量完整性校验——未配置时输出明确告警日志
    # （验证码、回执、审核通知等邮件将无法投递；后台「系统设置」页同步展示警告横幅）
    from app.core.mailer import is_configured as _mailer_is_configured, current_provider as _mail_provider
    if not _mailer_is_configured():
        logger.warning(
            "邮件通道未配置（provider=%s）：注册验证码 / 报名审核通知 / Bug 反馈回执邮件均无法投递",
            _mail_provider(),
        )
        logger.warning(
            "  → 请在 backend/.env 补齐 SMTP_HOST / SMTP_PORT / SMTP_USERNAME / SMTP_PASSWORD / SMTP_FROM"
        )
        logger.warning(
            "  → 或改用 MAIL_PROVIDER=graph 并配置 GRAPH_* 凭据；改完重启后端"
        )
    await _init_db()
    # 日志上下文：站点默认语言 / 时区 / 后台配置的日志语言（语言只影响日志，不影响前端界面）
    from app.core.log import set_site_log_context

    try:
        async with async_session() as _session:
            _rec = await _session.get(SystemSetting, 1)
        if _rec is not None:
            set_site_log_context(
                locale=_rec.sys_default_locale,
                timezone=_rec.sys_default_timezone,
                log_language=_rec.sys_log_language,
            )
    except Exception:
        logger.debug("日志语言 / 时区上下文初始化失败，沿用默认值", exc_info=True)
    # 上次进程遗留的 pending/running 后台任务 → 标记为 failed（中断）
    from app.core.background_tasks import recover_interrupted
    from app.core.background_tasks import shutdown as bg_tasks_shutdown

    await recover_interrupted()
    task = asyncio.create_task(_maintenance_loop())
    kv_task = asyncio.create_task(_kv_sweep_loop())
    try:
        yield
    finally:
        # 必须先取消并等待后台任务收尾：它们可能正持有数据库连接，
        # 若在连接借出期间直接让事件循环退出，aiosqlite 工作线程的关闭回调
        # 会投递到已停止的循环，导致优雅关闭永久挂起（测试 / 多 worker 重启必现）。
        task.cancel()
        kv_task.cancel()
        await asyncio.gather(task, kv_task, return_exceptions=True)
        # 用户触发的后台异步任务（数据库导出等）同样先收尾
        await bg_tasks_shutdown()
        # 在当前循环内主动释放连接池，避免连接被 GC 终结时跨循环 terminate 死锁
        await engine.dispose()


def _validate_topology() -> None:
    """多 worker / 多实例约束：限流、cron 选举与 KV 兜底目前都是进程内状态。"""
    try:
        workers = int(os.environ.get("WEB_CONCURRENCY", "1"))
    except ValueError:
        workers = 1
    if workers <= 1:
        return
    problems = []
    if not settings.REDIS_URL:
        problems.append("REDIS_URL 未配置（限流 / 封禁 / 会话无法跨进程共享）")
    if settings.DATABASE_URL.startswith("sqlite"):
        problems.append("SQLite 不支持多进程并发写入（请切换 PostgreSQL）")
    if problems:
        logger.critical(
            "FATAL: 检测到 WEB_CONCURRENCY=%d，但拓扑不满足多实例要求：%s",
            workers, "；".join(problems),
        )
        raise SystemExit(1)


def _validate_break_glass_env() -> None:
    """Break-Glass fail-closed：默认/弱凭据一律拒绝启用；未显式启用则保持关闭。"""
    from app.core.security import is_bcrypt_hash

    enabled = settings.SUPER_ADMIN_ENABLED.strip().lower()
    problems = []
    if enabled not in ("true", "false"):
        problems.append("SUPER_ADMIN_ENABLED must be 'true' or 'false'")
    if enabled == "true":
        if not settings.SUPER_ADMIN_USERNAME.strip():
            problems.append("SUPER_ADMIN_USERNAME is empty")
        if not is_bcrypt_hash(settings.SUPER_ADMIN_PASSWORD_HASH):
            problems.append("SUPER_ADMIN_PASSWORD_HASH is missing or not a bcrypt hash")
        elif settings.break_glass_uses_default_hash:
            problems.append(
                "SUPER_ADMIN_PASSWORD_HASH is the built-in default hash (plaintext 'admin'); "
                "generate a unique hash before enabling Break-Glass"
            )
    if problems:
        # 只输出问题类别，绝不输出凭据内容（哈希/用户名不打日志）
        logger.critical(
            "FATAL: Break-Glass credentials are unsafe. Cannot start server. "
            "Please configure SUPER_ADMIN_* environment variables. (%s)",
            "; ".join(problems),
        )
        raise SystemExit(1)
    if enabled != "true":
        logger.warning("Break-Glass 应急账号未启用（SUPER_ADMIN_ENABLED 未显式设为 true）。")


def _validate_environment() -> None:
    """运行环境校验 + 生产防护：ENVIRONMENT 仅允许 dev / prod 两个值。

    dev = 本地调试专用：注册 / 找回密码 / 二次验证等验证码跳过真实邮件投递，
    仅记录到服务端日志。生产环境（全站 HTTPS，COOKIE_SECURE=true）绝不允许
    开启 dev，否则邮箱校验会被绕过 —— 命中时直接 FATAL 退出，防止误配上线。
    """
    env = settings.ENVIRONMENT.strip().lower()
    if env not in ("", "dev", "prod"):
        logger.critical(
            "FATAL: ENVIRONMENT 仅支持 'dev' / 'prod'，当前为 %r。请修正后重启。",
            settings.ENVIRONMENT,
        )
        raise SystemExit(1)
    samesite = settings.COOKIE_SAMESITE.strip().lower()
    if samesite not in ("strict", "lax", "none"):
        logger.critical("FATAL: COOKIE_SAMESITE 仅支持 strict / lax / none，当前为 %r", samesite)
        raise SystemExit(1)
    if samesite == "none" and settings.COOKIE_SECURE.strip().lower() == "false":
        logger.critical("FATAL: SameSite=None 的 Cookie 必须带 Secure，禁止 COOKIE_SECURE=false")
        raise SystemExit(1)
    if not settings.is_dev:
        return
    if settings.COOKIE_SECURE.strip().lower() == "true":
        logger.critical(
            "FATAL: 检测到 ENVIRONMENT=dev 且 COOKIE_SECURE=true（生产特征），"
            "禁止在生产环境跳过邮箱验证。请将 ENVIRONMENT 设为 prod。"
        )
        raise SystemExit(1)
    logger.warning(
        "运行环境 = dev：注册 / 找回密码 / 二次验证等验证码将跳过邮件投递，"
        "仅记录到服务端日志（严禁用于生产部署）。"
    )


async def _kv_sweep_loop() -> None:
    """KV 内存兜底后端的周期过期清扫（Redis 后端为空操作）。"""
    from app.core.kv import start_sweep

    while True:
        try:
            await start_sweep()
        except Exception:
            logger.exception("KV 清扫任务执行失败")
        await asyncio.sleep(60)


app = FastAPI(
    title="GDUECA 社团官网后端",
    description="广东第二师范学院计算机协会官网 FastAPI 后端 — 活动发布、报名收集、Bug 反馈、权限管理、数据导出",
    version=PROJECT_VERSION,
    lifespan=lifespan,
    # 生产环境默认关闭接口文档，减少攻击面
    docs_url="/docs" if settings.ENABLE_API_DOCS else None,
    redoc_url="/redoc" if settings.ENABLE_API_DOCS else None,
    openapi_url="/openapi.json" if settings.ENABLE_API_DOCS else None,
)

# ---------- 全局异常处理器（禁止向前端输出堆栈） ----------
register_exception_handlers(app)

# ---------- 中间件（后注册的在外层） ----------
# 1. CSRF：写请求校验 X-CSRF-Token 与来源（最内层，先于路由执行）
app.middleware("http")(csrf_middleware)
# 1.5 管理端全局强制门：/api/admin/* 必须已登录且为管理员级角色（P0 硬性规则），
#     否则直接 401/403；细粒度模块权限仍由各路由依赖校验（两层防御）
app.middleware("http")(admin_gate_middleware)
# 2. 限流（令牌桶，每 IP）
app.middleware("http")(rate_limit_middleware)
# 3. IP 黑白名单 + Host 白名单
app.middleware("http")(ip_rules_middleware)
# 4. 安全响应头（覆盖所有响应，包括被拦截的请求）
app.middleware("http")(security_headers_middleware)
# 5. CORS：登录态走 Cookie，必须显式列出来源，禁止 "*"
#    推荐前端通过同源反代访问 /api（Next.js rewrites / Nginx），此时无需 CORS
if settings.cors_origins_list:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", CSRF_HEADER],
        # 暴露 trace / request id 与标准 Date 头（Date 不在 CORS 默认可读白名单内，
        # 跨域部署时前端需读取它校准服务器时间，见 SPEC §9）
        expose_headers=[TRACE_HEADER, REQUEST_ID_HEADER, "Date"],
    )
# 6. traceId（最外层）：覆盖所有请求，包括被 CORS / 黑名单 / CSRF 拦截的请求
app.middleware("http")(trace_middleware)


# ---------- 健康检查（新壳示范接口） ----------
# 旧的内联 /health 已迁移到 app.api.health 模块（响应壳统一化改造的第一批示范接口）

# ---------- 注册路由 ----------
app.include_router(health.router)
app.include_router(private_files.router)
app.include_router(version.router)
app.include_router(geo.router)
app.include_router(i18n_public.router)
app.include_router(auth.router)
app.include_router(auth_admin.router)
app.include_router(auth_sessions.router)
app.include_router(email_change.router)
app.include_router(recovery_codes.router)
app.include_router(recovery_review.router)
app.include_router(account.router)
app.include_router(users.router)
app.include_router(activities.router)
app.include_router(activities.admin_router)
app.include_router(activity_categories.public_router)
app.include_router(activity_categories.admin_router)
# /api/events 兼容别名（审计项 P2-13）：前台路由叫 events、后端资源叫 activities，
# 只开放两条只读接口并排除在 OpenAPI 之外，避免出现两套并列契约。
from app.schemas.activity import ActivityOut  # noqa: E402

app.add_api_route(
    "/api/events",
    activities.list_activities,
    methods=["GET"],
    response_model=list[ActivityOut],
    include_in_schema=False,
)
app.add_api_route(
    "/api/events/{activity_id}",
    activities.get_activity,
    methods=["GET"],
    response_model=ActivityOut,
    include_in_schema=False,
)
app.include_router(announcements.public_router)
app.include_router(announcements.admin_router)
app.include_router(pet.router)
app.include_router(pet.admin_router)
app.include_router(notifications.router)
app.include_router(content.public_router)
app.include_router(content.admin_router)
app.include_router(friends.public_router)
app.include_router(friends.admin_router)
app.include_router(site.public_router)
app.include_router(site.admin_router)
app.include_router(hero.public_router)
app.include_router(hero.admin_router)
app.include_router(members.public_router)
app.include_router(members.admin_router)
app.include_router(recruitment.public_router)
app.include_router(recruitment.admin_router)
app.include_router(blog.public_router)
app.include_router(blog.admin_router)
app.include_router(projects.public_router)
app.include_router(projects.admin_router)
app.include_router(themes.public_router)
app.include_router(themes.admin_router)
app.include_router(comments.public_router)
app.include_router(comments.admin_router)
app.include_router(oauth.public_router)
app.include_router(oauth.admin_router)
app.include_router(sso.public_router)
app.include_router(sso.admin_router)
app.include_router(realname.router)
app.include_router(realname.admin_router)
app.include_router(register.router)
app.include_router(bug_report.router)
app.include_router(system.router)
app.include_router(system.admin_config_router)
app.include_router(system_init.router)
app.include_router(translations.router)
app.include_router(query.router)
app.include_router(admin_stats.router)
app.include_router(stats.router)
app.include_router(media.router)
app.include_router(audit.router)
app.include_router(audit.db_trace_router)
app.include_router(audit.bg_router)
app.include_router(recycle.router)
app.include_router(security.router)
app.include_router(security.admin_router)
app.include_router(roles.router)
# 后台异步任务（数据库导出等）：任务查询/关闭 + 数据库维护提交入口
app.include_router(background_tasks.router)
app.include_router(db_maintenance.router)
# V0.5.7 系统重置（最高危；仅 super_admin / Break-Glass）
app.include_router(system_reset.router)
# ---------- Phase 8: Memo 碎片笔记 + 全局共享标签 ----------
# 注意：author_router 与 public_router 共享 /api/memos 前缀；
# FastAPI 按注册顺序匹配，必须先注册具体路径（公开 /shared/{share_slug} 等），再注册参数路由（{memo_id}）。
app.include_router(tags.router)
app.include_router(memos.public_router)
app.include_router(memos.author_router)
app.include_router(memos.user_router)
app.include_router(memos.admin_router)
app.include_router(badges.router)
# ---------- Module D：系统基础数据（学院/年级/专业/班级）+ 学校验证 + 社团报名 ----------
app.include_router(sys_data.public_router)
app.include_router(sys_data.admin_router)
app.include_router(school_verify.router)
app.include_router(school_verify.admin_router)
app.include_router(club_apply.router)
app.include_router(club_apply.admin_router)
# V0.5.8 安全问题预设题库后台 CRUD
app.include_router(security_questions.router)
# V0.6.1 需求5：举报提交 + 后台举报审核
app.include_router(reports.router)
app.include_router(reports.admin_router)

# ---------- 静态文件服务：仅挂载可公开访问的目录 ----------
# memos / realname / mail-attachments 一律不暴露静态目录，改走 /api/files 鉴权下载。
# 单数目录为 MediaCategory 实际写入路径，复数为历史兼容别名，两者都只暴露公开文件
PUBLIC_UPLOAD_DIRS = (
    "avatar", "avatars", "member", "members", "banners", "blog", "hero",
    "announcements", "cover", "misc",
)
for _dir in PUBLIC_UPLOAD_DIRS + ("memos", "realname", "mail-attachments"):
    os.makedirs(f"uploads/{_dir}", exist_ok=True)
for _dir in PUBLIC_UPLOAD_DIRS:
    app.mount(
        f"/uploads/{_dir}",
        StaticFiles(directory=f"uploads/{_dir}"),
        name=f"uploads-{_dir}",
    )
