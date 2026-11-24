"""历史 schema DDL 操作：仅供 Alembic 迁移与开发模式兼容引导调用。

生产启动期禁止执行写 DDL；所有结构变更必须落在 backend/alembic/versions/。
"""
from __future__ import annotations

import logging
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import delete as sa_delete
from sqlalchemy import func, inspect, select, text

from app.core.config import get_settings
from app.db.models import Base, CommentStatus
from app.utils.receipt import gen_receipt_code

logger = logging.getLogger("gdueca")
settings = get_settings()


def _backup_sqlite_before_rebuild(table: str) -> None:
    """整表重建前先做文件级一致性快照，避免半迁移状态永久丢失数据。

    启动阶段尚未对外提供写入，因此文件级拷贝是一致的；备份失败必须中止迁移。
    """
    if not settings.DATABASE_URL.startswith("sqlite"):
        return
    src = Path(settings.DATABASE_URL.split("///", 1)[-1])
    if not src.is_file():
        return
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    dst = Path("backups") / f"pre_rebuild_{table}_{stamp}.db"
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)
    logger.info("整表重建 %s 前已备份到 %s", table, dst)


# ---------- 启动时：建表 + 轻量列迁移 + 初始化超级管理员 ----------
async def _rebuild_users_student_id_nullable(conn):
    """users.student_id 由 NOT NULL 改为可空（V1.2 Module D：社会成员无学号）。

    SQLite 不支持 ALTER COLUMN，需整表重建（12-step 流程）：
    按 sqlite_master 原始 DDL 复制建 users_new（仅补丁 student_id 可空）→
    原样复制数据 → DROP 旧表（连带旧索引）→ RENAME 回 users → 重建原索引。
    本项目 SQLite 未开启外键 pragma（announcements.py 等处已确认），
    DROP users 不会触发子表 FK 校验；子表 FK 文本引用的表名在 RENAME 后保持有效。
    """
    import re

    from sqlalchemy import text

    if conn.dialect.name != "sqlite":
        return  # 仅 SQLite 需要整表重建；PostgreSQL 由 create_all 按新模型建表
    rows = await conn.execute(text("PRAGMA table_info(users)"))
    infos = rows.fetchall()
    if not infos:
        return  # 全新库：create_all 已按新模型建表（student_id 本就可空）
    sid = next((c for c in infos if c[1] == "student_id"), None)
    if sid is None or sid[3] == 0:
        return  # 列不存在或已可空

    ddl = (await conn.execute(text(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='users'"
    ))).scalar_one()
    new_ddl = ddl.replace("CREATE TABLE users", "CREATE TABLE users_new", 1)
    patched = re.sub(
        r'(?P<col>"?student_id"?)\s+VARCHAR\(32\)\s+NOT\s+NULL',
        r"\g<col> VARCHAR(32)",
        new_ddl,
        count=1,
    )
    if patched == new_ddl:
        logger.warning("users 重建迁移：未能定位 student_id NOT NULL 定义，跳过")
        return
    # 先取出旧表索引 DDL（DROP TABLE 会连索引一起删除；索引 DDL 引用表名 users，RENAME 后可直接复用）
    idx_ddls = [r[0] for r in (await conn.execute(text(
        "SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='users' "
        "AND sql IS NOT NULL"
    ))).fetchall()]
    _backup_sqlite_before_rebuild("users")
    await conn.execute(text(patched))
    await conn.execute(text("INSERT INTO users_new SELECT * FROM users"))
    await conn.execute(text("DROP TABLE users"))
    await conn.execute(text("ALTER TABLE users_new RENAME TO users"))
    for stmt in idx_ddls:
        await conn.execute(text(stmt))
    logger.info("users.student_id 已迁移为可空（整表重建，%d 列）", len(infos))


async def _rebuild_club_apply_user_id_nullable(conn):
    """club_apply_records.user_id 由 NOT NULL 改为可空（V0.5.9 需求5：访客免注册报名无账号）。

    SQLite 不支持 ALTER COLUMN，需整表重建（与 _rebuild_users_student_id_nullable
    同一套 12-step 流程）：按 sqlite_master 原始 DDL 复制建 club_apply_records_new
    （仅补丁 user_id 可空）→ 原样复制数据 → DROP 旧表 → RENAME 回原表名 → 重建原索引。
    receipt_code 的 UNIQUE 约束写在表 DDL 内随复制保留，ix_* 索引由索引 DDL 重建。
    """
    import re

    from sqlalchemy import text

    if conn.dialect.name != "sqlite":
        return  # 仅 SQLite 需要整表重建；PostgreSQL 由 create_all 按新模型建表
    rows = await conn.execute(text("PRAGMA table_info(club_apply_records)"))
    infos = rows.fetchall()
    if not infos:
        return  # 全新库：create_all 已按新模型建表（user_id 本就可空）
    uid = next((c for c in infos if c[1] == "user_id"), None)
    if uid is None or uid[3] == 0:
        return  # 列不存在或已可空

    ddl = (await conn.execute(text(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='club_apply_records'"
    ))).scalar_one()
    new_ddl = ddl.replace(
        "CREATE TABLE club_apply_records", "CREATE TABLE club_apply_records_new", 1)
    patched = re.sub(
        r'(?P<col>"?user_id"?)\s+INTEGER\s+NOT\s+NULL',
        r"\g<col> INTEGER",
        new_ddl,
        count=1,
    )
    if patched == new_ddl:
        logger.warning("club_apply_records 重建迁移：未能定位 user_id NOT NULL 定义，跳过")
        return
    # 先取出旧表索引 DDL（DROP TABLE 会连索引一起删除；RENAME 后可直接复用）
    idx_ddls = [r[0] for r in (await conn.execute(text(
        "SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='club_apply_records' "
        "AND sql IS NOT NULL"
    ))).fetchall()]
    _backup_sqlite_before_rebuild("club_apply_records")
    await conn.execute(text(patched))
    await conn.execute(text("INSERT INTO club_apply_records_new SELECT * FROM club_apply_records"))
    await conn.execute(text("DROP TABLE club_apply_records"))
    await conn.execute(text("ALTER TABLE club_apply_records_new RENAME TO club_apply_records"))
    for stmt in idx_ddls:
        await conn.execute(text(stmt))
    logger.info("club_apply_records.user_id 已迁移为可空（整表重建，%d 列）", len(infos))


async def _split_audit_request_id(conn) -> None:
    """audit_logs 拆分 request_id / trace_id（SQLite 与 PostgreSQL 通用，仅执行一次）。

    旧库的 trace_id 实为请求 id；新语义下 trace_id 只表示数据库写操作 trace（对应 db_traces）。
    仅在 request_id 列尚不存在时（即首次升级）搬迁历史值，避免误搬新产生的后台写操作 trace。
    """
    from sqlalchemy import inspect as sa_inspect
    from sqlalchemy import text

    cols = await conn.run_sync(lambda c: {col["name"] for col in sa_inspect(c).get_columns("audit_logs")})
    if "request_id" in cols:
        return
    await conn.execute(text("ALTER TABLE audit_logs ADD COLUMN request_id VARCHAR(64) NULL"))
    await conn.execute(text("UPDATE audit_logs SET request_id = trace_id, trace_id = NULL"))
    await conn.execute(text(
        "CREATE INDEX IF NOT EXISTS ix_audit_logs_request_id ON audit_logs (request_id)"
    ))
    logger.info("audit_logs 已拆分 request_id（历史 trace_id 迁入 request_id）")


async def _migrate_columns(conn):
    """SQLite 轻量迁移：为已有表补缺失列（create_all 不会给旧表加列）。"""
    from sqlalchemy import text

    expected = {
        "audit_logs": [
            ("trace_id", "VARCHAR(64) NULL"),
            # Break-Glass 应急账号操作者标识（user_id 保持 NULL）
            ("actor", "VARCHAR(64) NULL"),
        ],
        "users": [
            ("password_changed_at", "DATETIME NULL"),
            ("timezone", "VARCHAR(64) NULL"),
            ("country", "VARCHAR(64) NULL"),
            ("region", "VARCHAR(128) NULL"),
            ("locality", "VARCHAR(128) NULL"),
            # 标准化地区编码（i18n：只存 code，不存显示文字）
            ("country_code", "VARCHAR(8) NULL"),
            ("subdiv1_code", "VARCHAR(32) NULL"),
            ("subdiv2_code", "VARCHAR(32) NULL"),
            ("locality_text", "VARCHAR(128) NULL"),
            ("permission_overrides", "JSON NULL"),
            # 实名验证（Phase 6）：未实名账号禁止进后台，仅可浏览前台
            ("realname_verified", "BOOLEAN DEFAULT 0"),
            ("realname_verified_at", "DATETIME NULL"),
            ("realname_submitted_at", "DATETIME NULL"),
            ("realname_note", "TEXT NULL"),
            # P0：展示昵称 + 软删除 + 时间戳
            ("display_name", "VARCHAR(64) NULL"),
            ("is_deleted", "BOOLEAN DEFAULT 0"),
            ("deleted_at", "DATETIME NULL"),
            ("updated_at", "DATETIME NULL"),
            ("last_login_at", "DATETIME NULL"),
            # 区域格式（只存编码 / 模式字符串，不存展示文本）
            ("primary_calendar", "VARCHAR(16) DEFAULT 'gregorian'"),
            ("secondary_calendar", "VARCHAR(16) NULL"),
            ("week_first_day", "VARCHAR(16) DEFAULT 'monday'"),
            ("date_short_pattern", "VARCHAR(32) DEFAULT 'YYYY-MM-DD'"),
            ("date_long_pattern", "VARCHAR(32) DEFAULT 'YYYY年M月D日'"),
            ("time_short_pattern", "VARCHAR(32) DEFAULT 'HH:mm'"),
            ("time_long_pattern", "VARCHAR(32) DEFAULT 'HH:mm:ss'"),
            # 本地化系统：用户个人偏好（NULL = 跟随系统全局）
            # default_currency→currency 由 renames 逻辑处理（旧库 rename，新库 create_all 直接建）
            ("locale", "VARCHAR(16) NULL"),
            ("region_code", "VARCHAR(16) NULL"),
            ("currency", "VARCHAR(8) NULL"),
            # ---- 个人资料扩展字段（规格补齐） ----
            ("gender", "VARCHAR(8) NULL"),
            ("birthday", "DATETIME NULL"),
            ("bio", "TEXT NULL"),
            ("theme", "VARCHAR(32) NULL"),
            ("profile_privacy", "JSON NULL"),
            # 更改绑定邮箱人工审核一次性豁免标记（用完即清）
            ("allow_manual_email_switch", "BOOLEAN DEFAULT 0"),
            # 社团职务（展示层，与权限解耦）：president / vice_president / member
            ("club_position", "VARCHAR(32) NULL"),
            # ---- Module D：身份分类与学校资料（外键 ID 关联系统基础表） ----
            ("identity_school_verified", "BOOLEAN DEFAULT 0"),
            ("college_id", "INTEGER NULL"),
            ("major_id", "INTEGER NULL"),
            ("grade_id", "INTEGER NULL"),
            ("class_id", "INTEGER NULL"),
            # ---- V0.5.5 §9.3：个人主页外观 ----
            ("profile_banner", "VARCHAR(256) NULL"),
            ("profile_banner_color", "VARCHAR(16) NULL"),
            # 安全问题（per-user 3 个）：存量用户默认 True（下次登录强制补设）；
            # 新注册 / 初始化向导完成时写 False
            ("must_set_security_questions", "BOOLEAN DEFAULT 1"),
            # ---- V0.6.1 需求5：个人主页隐藏 + 临时封禁到期 ----
            ("profile_hidden", "BOOLEAN DEFAULT 0"),
            ("ban_until", "DATETIME NULL"),
            # ---- V0.6.3 需求7：自定义角色组关联 ----
            ("custom_role_id", "INTEGER NULL REFERENCES custom_roles(id)"),
        ],
        "announcements": [
            # V0.6.1 需求4：发布者介绍 + 多语言覆盖
            ("publisher_intro", "VARCHAR(200) NULL"),
            ("i18n", "JSON NULL"),
        ],
        "activities": [
            ("checkin_open", "BOOLEAN DEFAULT 0"),
            # Phase 3：活动开始/结束时间（状态自动识别 + 双必填校验）
            ("start_at", "DATETIME NULL"),
            ("end_at", "DATETIME NULL"),
            # CMS 对接：列表短描述 / 前台标识 slug / 实际参与人数（markdown 历史数据迁移）
            ("description", "VARCHAR(300) NOT NULL DEFAULT ''"),
            # SQLite ADD COLUMN 不支持 UNIQUE，唯一性由下方部分唯一索引保证
            ("slug", "VARCHAR(64) NULL"),
            ("participants", "INTEGER NULL"),
            # P0：操作管理员 + 软删除
            ("operator_admin_id", "INTEGER NULL"),
            ("is_deleted", "BOOLEAN DEFAULT 0"),
            ("deleted_at", "DATETIME NULL"),
        ],
        "registrations": [
            ("checked_in_at", "DATETIME NULL"),
            ("submit_ip", "VARCHAR(64) NULL"),
            ("source", "VARCHAR(16) NOT NULL DEFAULT 'FORM'"),
        ],
        "bug_reports": [("submit_ip", "VARCHAR(64) NULL")],
        # V0.5.8 §5.3：人工审核找回账号双表单扩展（校内 / 社会外部）
        "password_reset_requests": [
            ("kind", "VARCHAR(16) DEFAULT 'legacy'"),
            ("real_name", "VARCHAR(64) NULL"),
            ("student_id", "VARCHAR(32) NULL"),
            ("id_card_enc", "TEXT NULL"),
            ("college", "VARCHAR(64) NULL"),
            ("major", "VARCHAR(64) NULL"),
            ("class_name", "VARCHAR(64) NULL"),
            ("register_time_hint", "VARCHAR(64) NULL"),
            ("old_password_matched", "BOOLEAN NULL"),
            ("matched_user_id", "INTEGER NULL"),
            ("handled_action", "VARCHAR(32) NULL"),
            ("submit_ip", "VARCHAR(64) NULL"),
        ],
        # 社团报名回执码（v0.5.0 切换到 club_apply_records 时遗漏，导致报名者无回执码）
        "club_apply_records": [("receipt_code", "VARCHAR(20) NULL")],
        # 博客展示用作者名（历史迁移内容无系统账号）+ 4 项统计指标
        "blog_posts": [
            ("author_name", "VARCHAR(64) NULL"),
            ("like_count", "INTEGER DEFAULT 0"),
            ("comment_count", "INTEGER DEFAULT 0"),
            ("share_count", "INTEGER DEFAULT 0"),
            ("favourite_count", "INTEGER DEFAULT 0"),
        ],
        # 评论系统：双布尔软删除字段（替代旧 CommentStatus 枚举）
        "comments": [
            ("is_deleted", "BOOLEAN DEFAULT 0"),
            ("is_hidden", "BOOLEAN DEFAULT 0"),
            # 评论区改版：登录用户关联账号（头像 / 主页链接）+ 设备类别
            ("user_id", "INTEGER NULL REFERENCES users(id)"),
            ("device", "VARCHAR(16) NULL"),
        ],
        # 随手笔记：分享计数
        "memos": [
            ("share_count", "INTEGER DEFAULT 0"),
        ],
        # 成员花名册扩展字段（Excel 批量导入；电话/微信仅管理端可见）
        "members": [
            ("gender", "VARCHAR(8) NULL"),
            ("grade", "VARCHAR(32) NULL"),
            ("department", "VARCHAR(64) NULL"),
            ("major_class", "VARCHAR(64) NULL"),
            ("phone", "VARCHAR(32) NULL"),
            ("wechat", "VARCHAR(64) NULL"),
            ("political_status", "VARCHAR(32) NULL"),
            ("is_intl_student", "BOOLEAN DEFAULT 0"),
        ],
        "login_sessions": [
            ("location_zh", "VARCHAR(128) NULL"),
            ("location_en", "VARCHAR(128) NULL"),
        ],
        "system_settings": [
            ("club_checkin_open", "BOOLEAN DEFAULT 0"),
            # system_timezone→sys_default_timezone 由 renames 处理（旧库 rename，新库 create_all 直接建）
            ("sys_default_timezone", "VARCHAR(64) DEFAULT 'Asia/Shanghai'"),
            ("network_port", "INTEGER DEFAULT 443"),
            ("network_listen_ip", "VARCHAR(64) DEFAULT '0.0.0.0'"),
            ("network_domains", "TEXT DEFAULT '[]'"),
            # 管理员可信来源 IP 白名单（Web 配置，优先于环境变量 ADMIN_TRUSTED_IPS）
            ("admin_trusted_ips", "TEXT DEFAULT '[]'"),
            # Phase 5：博客评论全局开关
            ("comments_enabled", "BOOLEAN DEFAULT 1"),
            # P0：活动自动归档开关
            ("auto_archive_events", "BOOLEAN DEFAULT 0"),
            # 全局登录会话空闲超时（分钟）
            ("session_idle_timeout_minutes", "INTEGER DEFAULT 30"),
            # ---------- 系统初始化向导（Break-Glass 体系） ----------
            ("system_initialized", "BOOLEAN DEFAULT 0"),
            ("break_glass_disabled", "BOOLEAN DEFAULT 0"),
            # 本地化系统全局默认（default_locale→sys_default_locale 等由 renames 处理）
            ("sys_default_locale", "VARCHAR(16) NULL"),
            ("sys_default_region", "VARCHAR(16) NULL"),
            ("sys_default_currency", "VARCHAR(8) NULL"),
            # V0.5.5 §3.3：邮件收发模块就绪开关
            ("mail_system_ready", "BOOLEAN DEFAULT 0"),
            # V0.6.1 需求5：举报审核通知开关
            ("report_notify_enabled", "BOOLEAN DEFAULT 1"),
        ],
    }
    await _split_audit_request_id(conn)
    if conn.dialect.name == "postgresql":
        # PostgreSQL 原生 ENUM 需显式追加新角色值
        await conn.execute(text("ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'MEMBER'"))
        # 公告 category 新枚举值：主页公告（原社团公告 club 改名）
        await conn.execute(text("ALTER TYPE announcementcategory ADD VALUE IF NOT EXISTS 'HOME'"))
    # 公告 category 历史数据兼容：社团公告 club → 主页公告 home（SAEnum 存枚举名）。
    # 转为文本再比较：PostgreSQL 原生 ENUM 已无 CLUB 值，直接比较会报 invalid input value
    await conn.execute(text(
        "UPDATE announcements SET category = 'HOME' WHERE CAST(category AS VARCHAR) = 'CLUB'"
    ))
    # 翻译缓存去重：缓存表无唯一约束，历史并发未命中可能产生重复行（按原文哈希+语言对保留最新一条）
    await conn.execute(text(
        "DELETE FROM translation_cache WHERE id NOT IN ("
        "SELECT MAX(id) FROM translation_cache "
        "GROUP BY source_hash, source_lang, target_lang)"
    ))
    if conn.dialect.name != "sqlite":
        return
    # 列重命名（旧列→新列）：仅当旧列存在且新列不存在时执行 ALTER TABLE RENAME COLUMN。
    # 旧库 rename 后新列已存在，下方 ADD COLUMN 循环会跳过；新库 create_all 直接建新列，rename 不触发。
    renames = {
        "users": [
            ("default_currency", "currency"),
        ],
        "system_settings": [
            ("system_timezone", "sys_default_timezone"),
            ("default_locale", "sys_default_locale"),
            ("default_region", "sys_default_region"),
        ],
    }
    for table, pairs in renames.items():
        rows = await conn.execute(text(f"PRAGMA table_info({table})"))
        existing_cols = {row[1] for row in rows}
        for old, new in pairs:
            if old in existing_cols and new not in existing_cols:
                await conn.execute(text(f"ALTER TABLE {table} RENAME COLUMN {old} TO {new}"))
                logger.info("已重命名 %s.%s → %s", table, old, new)
    for table, columns in expected.items():
        rows = await conn.execute(text(f"PRAGMA table_info({table})"))
        existing = {row[1] for row in rows}
        for col, ddl in columns:
            if col not in existing:
                await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {ddl}"))
    # 报名来源旧默认值：早期 ADD COLUMN 以枚举值 'form' 回填，SAEnum 按枚举名读取会 LookupError
    await conn.execute(text("UPDATE registrations SET source = 'FORM' WHERE source = 'form'"))
    # 评论旧枚举 status → 双布尔回填（仅当 status 列存在时执行；新库无此列跳过）
    rows = await conn.execute(text("PRAGMA table_info(comments)"))
    has_status_col = any(row[1] == "status" for row in rows)
    if has_status_col:
        await conn.execute(text(
            "UPDATE comments SET is_deleted=1 WHERE status='USER_DELETED' AND is_deleted=0"
        ))
        await conn.execute(text(
            "UPDATE comments SET is_hidden=1 WHERE status='ADMIN_REMOVED' AND is_hidden=0"
        ))
        logger.info("评论旧枚举 status 已回填至 is_deleted/is_hidden")
    await conn.execute(text(
        "CREATE INDEX IF NOT EXISTS ix_audit_logs_trace_id ON audit_logs (trace_id)"
    ))
    # 活动 slug 部分唯一索引（迁移自 markdown 的前台标识；NULL 不去重）
    await conn.execute(text(
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_activities_slug ON activities (slug) WHERE slug IS NOT NULL"
    ))
    # 评论关联账号索引（ADD COLUMN 不会建索引）
    await conn.execute(text(
        "CREATE INDEX IF NOT EXISTS ix_comments_user_id ON comments (user_id)"
    ))
    # 社团报名回执码：ADD COLUMN 不能带 UNIQUE，单独建唯一索引后回填存量记录
    await conn.execute(text(
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_club_apply_records_receipt_code "
        "ON club_apply_records (receipt_code)"
    ))
    await _backfill_club_apply_receipts(conn)


def _default_sql(col, dialect) -> str | None:
    """模型列默认值 → SQL 字面量（server_default 优先，其次标量 default）；无法表达返回 None。"""
    import enum

    if col.server_default is not None and hasattr(col.server_default, "arg"):
        arg = col.server_default.arg
        if isinstance(arg, str):
            return "'" + arg.replace("'", "''") + "'"
        return str(arg.compile(dialect=dialect))
    if col.default is None or not col.default.is_scalar:
        return None  # 无默认 / 可调用默认（如 datetime.now）
    value = col.default.arg
    if isinstance(value, enum.Enum):
        value = value.name  # SAEnum 按枚举名存储
    try:
        proc = col.type.literal_processor(dialect)
    except NotImplementedError:
        return None
    return proc(value) if proc else None


def _add_column_sql(col, dialect) -> str:
    """生成补列 DDL（SQLite / PostgreSQL 通用）。

    无可用默认值的非空列按可空补列（存量行无法回填，ADD COLUMN NOT NULL 会失败）；
    外键以列级 REFERENCES 内联（两种方言均支持）；唯一约束不补（SQLite 不支持，记日志）。
    """
    q = dialect.identifier_preparer
    parts = [q.quote(col.name), col.type.compile(dialect=dialect)]
    default = _default_sql(col, dialect)
    if default is not None:
        parts.append(f"DEFAULT {default}")
        if not col.nullable:
            parts.append("NOT NULL")
    fks = list(col.foreign_keys)
    if len(fks) == 1:
        target = fks[0].column
        parts.append(f"REFERENCES {q.format_table(target.table)} ({q.quote(target.name)})")
    return f"ALTER TABLE {q.format_table(col.table)} ADD COLUMN {' '.join(parts)}"


async def _add_missing_model_columns(conn, metadata=None) -> list[str]:
    """按 ORM 模型补齐已有表缺失的列（SQLite / PostgreSQL 通用）。

    create_all 只建新表、不给旧表加列；本函数对比模型与库中实际列，缺哪列补哪列，
    并补建涉及新列的索引与 PostgreSQL 原生 ENUM 类型。在 _migrate_columns 之后执行：
    SQLite 手写清单里的列（带存量数据专用默认值）已先补上，这里只兜底清单遗漏的列。
    返回补上的 "表.列" 列表。
    """
    from sqlalchemy import Enum as SAEnum
    from sqlalchemy import inspect as sa_inspect
    from sqlalchemy import text

    metadata = metadata if metadata is not None else Base.metadata
    dialect = conn.dialect
    existing = await conn.run_sync(lambda c: {
        t: {col["name"] for col in sa_inspect(c).get_columns(t)}
        for t in sa_inspect(c).get_table_names()
    })
    added: list[str] = []
    for table in metadata.sorted_tables:
        have = existing.get(table.name)
        if have is None:
            continue  # 新表由 create_all 建
        new_cols = [c for c in table.columns if c.name not in have]
        for col in new_cols:
            if isinstance(col.type, SAEnum) and dialect.name == "postgresql":
                await conn.run_sync(lambda c, t=col.type: t.create(c, checkfirst=True))
            await conn.execute(text(_add_column_sql(col, dialect)))
            if col.unique:
                logger.warning("补列 %s.%s：唯一约束未自动补建，请手动处理", table.name, col.name)
            added.append(f"{table.name}.{col.name}")
        names = {c.name for c in new_cols}
        for idx in table.indexes:
            if names & {c.name for c in idx.columns}:
                await conn.run_sync(lambda c, i=idx: i.create(c, checkfirst=True))
    if added:
        logger.info("已按模型补齐缺失列：%s", ", ".join(added))
    return added


async def _backfill_club_apply_receipts(conn) -> None:
    """为缺少回执码的存量社团报名补发回执码（与 registrations 跨表查重）。"""
    from sqlalchemy import text

    missing = (await conn.execute(text(
        "SELECT id FROM club_apply_records WHERE receipt_code IS NULL"
    ))).scalars().all()
    if not missing:
        return
    taken = set((await conn.execute(text(
        "SELECT receipt_code FROM registrations UNION SELECT receipt_code FROM club_apply_records "
        "WHERE receipt_code IS NOT NULL"
    ))).scalars().all())
    for rid in missing:
        code = gen_receipt_code()
        while code in taken:
            code = gen_receipt_code()
        taken.add(code)
        await conn.execute(
            text("UPDATE club_apply_records SET receipt_code = :c WHERE id = :i"),
            {"c": code, "i": rid},
        )
    logger.info("已为 %d 条社团报名补发回执码", len(missing))


