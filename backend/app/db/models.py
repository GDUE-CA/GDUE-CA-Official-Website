"""SQLAlchemy ORM 模型。"""
from datetime import datetime, timezone
from enum import Enum

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Enum as SAEnum,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    TypeDecorator,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from app.core.log import current_request_id, current_trace_id
from app.core.uid import generate_uid


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class UTCDateTime(TypeDecorator):
    """时间列统一存 naive UTC（项目既有约定）：写入时把带时区的值换算为 UTC 并去掉 tzinfo。

    SQLite 写入时本就静默丢弃 tzinfo；PostgreSQL（asyncpg）的 TIMESTAMP WITHOUT TIME ZONE
    拒绝带时区的值，因此所有 DateTime 列经由此类型，两种数据库行为一致。读取仍为 naive。
    """

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if isinstance(value, datetime) and value.tzinfo is not None:
            return value.astimezone(timezone.utc).replace(tzinfo=None)
        return value


class Base(DeclarativeBase):
    pass


# ---------- 用户 ----------
class UserRole(str, Enum):
    SUPER_ADMIN = "super_admin"
    ADMIN = "admin"
    EDITOR = "editor"
    MEMBER = "member"   # 普通成员：无后台权限


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # 对外稳定账号 ID（SSO / OIDC 绑定用）：与 username 解耦，创建后永不修改。
    # 格式见 app/core/uid.py（9 位纯数字，首位 1–9，随机非连续）。
    uid: Mapped[str] = mapped_column(String(16), unique=True, index=True, default=generate_uid)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    # bcrypt 加盐哈希（不存储原始密码）
    password_hash: Mapped[str] = mapped_column(String(256))
    role: Mapped[UserRole] = mapped_column(SAEnum(UserRole))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # 默认管理员首次登录后必须改密
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False)
    # 登录失败处理已迁移至（账号+维度）阶梯防爆破（app/core/brute_force.py，数据存 KV/Redis）
    password_changed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # 更改绑定邮箱人工审核一次性豁免标记：管理员同意人工申请后置 True，
    # 用户端凭此跳过身份校验完成换绑，成功瞬间同事务清除（一次性，禁止复用）
    allow_manual_email_switch: Mapped[bool] = mapped_column(Boolean, default=False)
    # --- 账号身份信息（用于身份验证和密码恢复） ---
    # 学号：社会成员为 NULL（V1.2 Module D 起）；学校成员由人工审核通过后写入
    student_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    real_name: Mapped[str] = mapped_column(String(64))               # 真实姓名
    phone: Mapped[str] = mapped_column(String(32))                   # 手机号（含区号）
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # ---- 个人主页外观（V0.5.5 §9.3）：NULL = 系统默认 ----
    # 封面图片 URL（/uploads/banners/ 下）；NULL 时回退 banner_color / 默认纯色
    profile_banner: Mapped[str | None] = mapped_column(String(256), nullable=True)
    # 自定义封面纯色（hex，如 #1e293b）；仅当无封面图时展示
    profile_banner_color: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # IANA 时区（如 Asia/Shanghai）；NULL = 使用浏览器自动探测
    timezone: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 用户物理位置：国家 + 省份/城市（手动设置或浏览器 Geolocation 自动定位）
    country: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 一级行政区（省/州）
    region: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # 二级行政区（市/郡）；为空时仅 country + region 两级
    locality: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # —— 标准化地区编码（i18n：只存 code，不存显示文字；前端按 code 查表渲染） ——
    # ISO-3166-1 二位国家/地区代码（如 CN / US / GB）
    country_code: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # 一级行政区代码（省/州/构成国/区/堂区/县市，如 CN-44）
    subdiv1_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # 二级行政区代码（城市，如 CN-44-01；HK/MO/TW 固定为 None）
    subdiv2_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # 无标准行政区时的自由文本地点（如小型岛国/自定义地点）
    locality_text: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # 模块级权限覆盖（JSON）：{"activities": ["view"], "review.bugs": ["view", "manage"]}
    # null = 完全按角色默认矩阵；仅 super_admin 可写
    permission_overrides: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # 自定义角色组（V0.6.3 需求7）：关联 custom_roles 表中 builtin_key 为 NULL 的行；
    # NULL = 使用内置角色默认矩阵。设置后完全替代内置角色默认（用户级 overrides 仍优先）。
    custom_role_id: Mapped[int | None] = mapped_column(
        ForeignKey("custom_roles.id"), nullable=True, index=True
    )
    # 实名验证（Phase 6）：未实名账号禁止进后台，仅可浏览前台
    realname_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    realname_verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    realname_submitted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    realname_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 展示昵称（公开注册 / 个人资料用；NULL = 回退 username）
    display_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 社团职务（纯展示层，与权限彻底解耦）：president / vice_president / member；
    # NULL = 外部公网注册用户（非在册成员）。仅由 super_admin 在后台设置，变更写审计。
    club_position: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # ---- Module D：身份分类与学校资料（外键 ID 关联系统基础表，禁止存文本） ----
    # 学校身份验证标记：仅管理员人工审核通过后置 True；社会成员恒 False
    identity_school_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    college_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_college.id"), nullable=True, index=True
    )
    major_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_major.id"), nullable=True, index=True
    )
    grade_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_grade.id"), nullable=True, index=True
    )
    class_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_class.id"), nullable=True, index=True
    )
    # ---- 区域格式（只存编码 / 模式字符串，不存展示文本；仅控制前端渲染层） ----
    # 主日历：gregorian / chinese / japanese / buddhist
    primary_calendar: Mapped[str] = mapped_column(String(16), default="gregorian")
    # 第二附加日历（仅附加展示）：None = 关闭
    secondary_calendar: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # 一周起始日：sunday / monday / tuesday
    week_first_day: Mapped[str] = mapped_column(String(16), default="monday")
    # 短日期格式模式（如 YYYY-MM-DD / DD/MM/YYYY）
    date_short_pattern: Mapped[str] = mapped_column(String(32), default="YYYY-MM-DD")
    # 长日期格式模式
    date_long_pattern: Mapped[str] = mapped_column(String(32), default="YYYY年M月D日")
    # 短时间格式（12/24 小时）
    time_short_pattern: Mapped[str] = mapped_column(String(32), default="HH:mm")
    # 长时间格式（带秒）
    time_long_pattern: Mapped[str] = mapped_column(String(32), default="HH:mm:ss")
    # 默认货币 ISO-4217（如 CNY/USD/EUR）；NULL = 跟随系统全局 sys_default_currency
    currency: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # 用户个人 UI 界面语言（如 zh-cn/en-us）；NULL = 跟随系统全局 sys_default_locale
    locale: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # 用户个人区域格式化代码（ISO-3166-1 二位，如 CN/GB/JP）；NULL = 跟随系统全局 sys_default_region
    region_code: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # ---- 个人资料扩展字段（Phase 规格补齐） ----
    # 性别：male / female / hidden（不显示）；NULL = 未设置
    gender: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # 生日（naive UTC 存储）；NULL = 未设置
    birthday: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # 个性签名 / 简介
    bio: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 主题预设：default / apple / festival:* ；NULL = 跟随系统默认
    theme: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # 隐私设置 JSON：{"gender":"public","bio":"public","birthday":"public"}
    # region 永久公开不在此 JSON 内
    profile_privacy: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # V0.6.1 需求5：个人主页隐藏标记（管理员审核通过举报后置 True）。
    # 访客访问返回「主页不可见」提示（非 404）；本人仍可正常进入编辑视图。
    profile_hidden: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    # V0.6.1 需求5：临时账号封禁到期时间（UTC naive）；到期后登录自动解除。
    ban_until: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # 软删除：True 送入内容回收站，定时任务 30 天后物理删除；删除后禁止登录
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # 安全问题（per-user 3 个）：注册/初始化时强制设 3 个，写完置 False；
    # 存量用户默认 True（下次登录强制补设）
    must_set_security_questions: Mapped[bool] = mapped_column(Boolean, default=True)

    # 安全问题关联：ORM 级联删除（SQLite 未开 FK pragma，靠 relationship cascade）
    security_questions: Mapped[list["UserSecurityQuestion"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin",
        back_populates="user",
    )


# ---------- 角色组（V0.6.3 需求7）：内置 4 角色 + 自定义角色组 ----------
class UserCustomRole(Base):
    """用户 ↔ 自定义角色组多对多关联（取代单 custom_role_id 的限制）。

    运行时按"任一 allow 优先 → 其次 readonly → 全部 deny 才 deny"合并，
    保留三态语义；custom_role_id 保留作为兼容的单组快捷入口。
    """
    __tablename__ = "user_custom_roles"
    __table_args__ = (UniqueConstraint("user_id", "role_id", name="uq_user_custom_role"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    role_id: Mapped[int] = mapped_column(
        ForeignKey("custom_roles.id", ondelete="CASCADE"), index=True
    )


class CustomRole(Base):
    """角色组定义：builtin_key 非空为内置角色行（super_admin/admin/editor/member），
    NULL 为自定义角色组。permissions 为完整模块矩阵 JSON：{module: ["view","manage"]}。

    保护规则（在 API 层强制）：
    - super_admin 行仅查看，不可编辑/删除（矩阵保存时拒绝写入）；
    - admin/editor/member 行可编辑不可删除；
    - 自定义角色组可完整 CRUD；删除时关联 users.custom_role_id 置 NULL。
    """
    __tablename__ = "custom_roles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True)
    # 内置角色键（对应 UserRole.value）；NULL = 自定义角色组
    builtin_key: Mapped[str | None] = mapped_column(String(32), unique=True, nullable=True)
    description: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # 完整权限矩阵：{"activities": ["view", "manage"], "security": ["view"]}
    permissions: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- 用户安全问题（per-user 3 个，答对 2/3 可恢复账号） ----------
class UserSecurityQuestion(Base):
    """用户安全问题：注册 / 初始化向导 / 登录后补设 3 个。

    预设问题存 i18n key（如 "sq.first_pet"），自输入问题存原文。
    答案规范化（去空格 + 小写 + SHA-256）后 bcrypt 哈希，不存明文。
    """
    __tablename__ = "user_security_questions"
    __table_args__ = (
        UniqueConstraint("user_id", "position", name="uq_usq_user_position"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # 问题文本：预设问题存 i18n key（如 "sq.first_pet"），自输入存原文
    question: Mapped[str] = mapped_column(String(256))
    # 答案的 bcrypt 哈希（规范化：去空格 + 小写 + SHA-256 + bcrypt）
    answer_hash: Mapped[str] = mapped_column(String(256))
    # 位置序号（1/2/3）：恢复时按 position 回显对应问题，校验对应答案
    position: Mapped[int] = mapped_column(Integer)
    # 是否自定义问题：True=用户输入原文，False=预设 key
    is_custom: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    user: Mapped["User"] = relationship(back_populates="security_questions")


# ---------- 安全问题预设题库（V0.5.8：后台可 CRUD，停用不删除） ----------
class SecurityPresetQuestion(Base):
    """管理员可维护的安全问题预设题库。

    - ``key`` 存历史 i18n key（如 ``sq.first_pet``），仅用于老数据关联与启动 seed 幂等；
      管理员新增的自定义预设题 ``key`` 为 NULL。
    - 用户安全问题表只存问题文本快照，不关联本表 ID，后台改题不影响老用户。
    - 已被用户使用过的题禁止物理删除，仅可停用（``enabled=False``）。
    """
    __tablename__ = "security_preset_questions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # 历史 i18n key（seed 的 10 条带 key；管理员新选题 key 为 NULL）
    key: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    question_zh: Mapped[str] = mapped_column(String(256))
    question_en: Mapped[str] = mapped_column(String(256))
    # 停用后新用户不可见，老用户数据不受影响
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- 社交关注（V0.5.5 §9.2）：单向关注；双向互关自动视为好友 ----------
class UserFollow(Base):
    __tablename__ = "user_follows"
    __table_args__ = (
        UniqueConstraint("follower_id", "followee_id", name="uq_user_follows_pair"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # 关注发起方
    follower_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), index=True
    )
    # 被关注方（单列索引供粉丝侧查询）
    followee_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


# ---------- 登录会话（设备管理 / 踢出登录 / 30 分钟滑动超时） ----------
class LoginSession(Base):
    __tablename__ = "login_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    # JWT jti，唯一标识一次登录会话
    session_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    # 设备名称（浏览器 + 操作系统），如 "Chrome 129 · Windows"
    device_name: Mapped[str] = mapped_column(String(128))
    # 设备型号，如 "Windows 10/11 桌面" / "iPhone" / "22081212C (Android 13)"
    device_model: Mapped[str] = mapped_column(String(128))
    # 完整 User-Agent（详细展示用）
    user_agent: Mapped[str] = mapped_column(String(512), default="")
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 登录地点（IP 归属地）：中文（ip2region）/ 英文（GeoLite2）；
    # "local"=本机回环，"intranet"=校园内网（枚举由前端按语言渲染）
    location_zh: Mapped[str | None] = mapped_column(String(128), nullable=True)
    location_en: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # 勾选「记住此设备」登录：空闲超时从 30 分钟放宽到 30 天
    remember_device: Mapped[bool] = mapped_column(Boolean, default=False)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    login_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    # 滑动续期：每次认证请求刷新
    last_active_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    # 会话硬顶：登录时间 + token 有效期
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)


# ---------- 用户界面显示偏好（/setting/界面与显示，跟随账号多端同步） ----------
class ColorScheme(str, Enum):
    LIGHT = "light"    # 浅色
    DARK = "dark"      # 深色
    SYSTEM = "system"  # 跟随系统


class UserDisplayPreference(Base):
    """界面显示偏好：风格主题 / 深浅色 / 字体缩放 / 横屏 / 减弱动画。每用户至多一行。"""
    __tablename__ = "user_display_preferences"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    # 风格主题 key（default / apple / festival:*）；NULL = 跟随系统默认
    theme_name: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # 深浅色模式
    color_scheme: Mapped[ColorScheme] = mapped_column(
        SAEnum(ColorScheme), default=ColorScheme.SYSTEM
    )
    # 字体缩放系数：1.0 = 默认，允许 0.85 ~ 1.30
    font_scale: Mapped[float] = mapped_column(Float, default=1.0)
    # 是否允许横屏（移动端偏好；前端视能力应用）
    enable_landscape: Mapped[bool] = mapped_column(Boolean, default=True)
    # 减弱动画：抽屉直接出现，页面/主题/入站过渡降级（前端视能力应用）
    reduce_motion: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- 用户通知偏好（/setting/通知设置；安全类通知强制锁定） ----------
class UserNotificationPreference(Base):
    """通知开关。内容互动/业务消息可自由开关；安全告警强制开启（security_notice_locked 恒为 True）。"""
    __tablename__ = "user_notification_preferences"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    # —— 内容互动类 ——
    # 笔记被点赞
    content_liked: Mapped[bool] = mapped_column(Boolean, default=True)
    # 笔记收到评论
    content_commented: Mapped[bool] = mapped_column(Boolean, default=True)
    # 我的评论收到回复
    content_replied: Mapped[bool] = mapped_column(Boolean, default=True)
    # —— 业务协作类 ——
    # 分配给我的任务
    biz_task_assigned: Mapped[bool] = mapped_column(Boolean, default=True)
    # 任务状态变更
    biz_task_changed: Mapped[bool] = mapped_column(Boolean, default=True)
    # 站内公告
    biz_announcement: Mapped[bool] = mapped_column(Boolean, default=True)
    # —— 账号安全类（锁死，前端置灰；后端忽略任何关闭请求） ——
    # 异地设备登录提醒
    security_new_device: Mapped[bool] = mapped_column(Boolean, default=True)
    # 密码修改 / 绑定变更提醒
    security_credential_change: Mapped[bool] = mapped_column(Boolean, default=True)
    # 安全通知锁定标记：恒为 True，仅作语义表达与前端展示依据
    security_notice_locked: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- 用户黑名单（/setting/隐私设置/黑名单） ----------
class UserBlock(Base):
    """拉黑关系：blocker 拉黑 blocked。被拉黑者无法访问其主页、评论、点赞。"""
    __tablename__ = "user_blocks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    blocker_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    blocked_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    __table_args__ = (
        UniqueConstraint("blocker_id", "blocked_id", name="uq_user_block_pair"),
    )


# ---------- 活动 ----------
class ActivityStatus(str, Enum):
    DRAFT = "draft"
    PUBLISHED = "published"
    REGISTRATION_OPEN = "registration_open"
    ENDED = "ended"
    ARCHIVED = "archived"


class ActivityCategory(Base):
    """活动分类标签（前台筛选 + 后台可增删改）。

    - slug 是活动 category 字段保存的稳定键，创建后不建议频繁改名；
    - name_zh / name_en 双语展示，其他语言回落英文；
    - enabled=false 时前台筛选与标签下拉不再展示，历史活动数据不受影响。
    """
    __tablename__ = "activity_categories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    slug: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    name_zh: Mapped[str] = mapped_column(String(64))
    name_en: Mapped[str] = mapped_column(String(64))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class Activity(Base):
    __tablename__ = "activities"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    # 列表短描述（前台活动列表/首页栏目展示；content 为详情正文）
    description: Mapped[str] = mapped_column(String(300), default="")
    # 前台展示用标识（历史数据迁移自 markdown slug；唯一、可空）
    slug: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True, index=True)
    content: Mapped[str] = mapped_column(Text)
    # 分类：历史数据为 lecture/competition/recruitment/workshop；后台可自由扩展
    category: Mapped[str] = mapped_column(String(64))
    status: Mapped[ActivityStatus] = mapped_column(SAEnum(ActivityStatus), default=ActivityStatus.DRAFT)
    register_start: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    register_end: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # 活动开始/结束时间（Phase 3：状态自动识别 + 双必填校验由后端强制）
    start_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    end_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    max_participants: Mapped[int] = mapped_column(Integer, default=0)  # 0 = 无上限
    # 实际参与人数（历史活动统计值；报名制活动可为空=未统计）
    participants: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cover_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # 签到开关：管理员在活动开始时手动开放，报名者凭回执码签到
    checkin_open: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    # 最后操作管理员（编辑 / 归档 / 删除等管理操作的操作人）
    operator_admin_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    # 软删除：True 送入内容回收站，定时任务 30 天后物理删除（与归档互不干扰）
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    registrations: Mapped[list["Registration"]] = relationship(back_populates="activity")


# ---------- 报名 ----------
class RegistrationStatus(str, Enum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    CHECKED_IN = "checked_in"


class RegistrationType(str, Enum):
    ACTIVITY = "activity"   # 活动报名（关联 Activity）
    CLUB = "club"           # 社团报名（意向部门入会）


class RegistrationSource(str, Enum):
    FORM = "form"       # 用户通过公开表单提交
    MANUAL = "manual"   # 管理员后台手动补录（线下报名 / 截止后增补）


class Registration(Base):
    __tablename__ = "registrations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # 回执码（唯一，用于扫码/输号查询进度）
    receipt_code: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    # 提交内容语言（detect_lang 检测结果：zh-cn / ja / en / ko 等，后台按此自动翻译）
    content_lang: Mapped[str] = mapped_column(String(8), default="zh-cn")
    # 提交来源 IP（内网 / 公网 / IPv6，取自 XFF → X-Real-IP → 直连）
    submit_ip: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    # 报名类型：activity 需关联活动，club 无需关联
    registration_type: Mapped[RegistrationType] = mapped_column(
        SAEnum(RegistrationType), default=RegistrationType.ACTIVITY, index=True
    )
    # 报名来源：form=公开表单提交；manual=管理员后台手动补录
    # SAEnum 存枚举名（FORM），server_default 须同为枚举名，否则 PostgreSQL 原生 ENUM 建表失败
    source: Mapped[RegistrationSource] = mapped_column(
        SAEnum(RegistrationSource), default=RegistrationSource.FORM, server_default="FORM"
    )
    activity_id: Mapped[int | None] = mapped_column(
        ForeignKey("activities.id"), nullable=True, index=True
    )
    name: Mapped[str] = mapped_column(String(64))
    student_id: Mapped[str] = mapped_column(String(32))
    college: Mapped[str] = mapped_column(String(128))
    major: Mapped[str] = mapped_column(String(128))
    phone_cc: Mapped[str] = mapped_column(String(16))  # 国家区号，如 +86
    phone_number: Mapped[str] = mapped_column(String(32))
    email: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # 意向部门（社团报名必填，活动报名可选）
    position: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 自我介绍
    introduction: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[RegistrationStatus] = mapped_column(
        SAEnum(RegistrationStatus), default=RegistrationStatus.PENDING
    )
    remark: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 签到时间（仅通过回执码公开签到接口产生，管理员不可手动设置）
    checked_in_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    submitted_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)

    activity: Mapped[Activity] = relationship(back_populates="registrations")


# ---------- 活动报名（登录用户一键报名，报名人数统计来源） ----------
class ActivityEnrol(Base):
    """活动报名表：登录用户对活动的一键报名记录。

    - 每个用户对同一活动仅一条记录（唯一约束）；取消报名置 is_deleted=True（软删）
    - 活动报名人数统计 = 该表 is_deleted=False 的计数
    - 账号软删除 / 物理清除时报名记录保留（统计完整性），仅用户物理清除时随之清理
    """
    __tablename__ = "activity_enrols"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    activity_id: Mapped[int] = mapped_column(ForeignKey("activities.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False)

    __table_args__ = (
        UniqueConstraint("activity_id", "user_id", name="uq_activity_enrol"),
    )


# ---------- Bug 反馈 ----------
class BugReport(Base):
    __tablename__ = "bug_reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    receipt_code: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    content_lang: Mapped[str] = mapped_column(String(8), default="zh-cn")
    # 提交来源 IP（内网 / 公网 / IPv6，取自 XFF → X-Real-IP → 直连）
    submit_ip: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    contact_email: Mapped[str | None] = mapped_column(String(128), nullable=True)
    contact_phone: Mapped[str | None] = mapped_column(String(48), nullable=True)
    description: Mapped[str] = mapped_column(Text)
    extra: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


# ---------- 翻译缓存 ----------
class TranslationCache(Base):
    """表单内容自动翻译的缓存，避免重复调用外部翻译接口。"""
    __tablename__ = "translation_cache"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_hash: Mapped[str] = mapped_column(String(64), index=True)  # 原文 SHA-256
    source_lang: Mapped[str] = mapped_column(String(8))
    target_lang: Mapped[str] = mapped_column(String(8))
    source_text: Mapped[str] = mapped_column(Text)
    translated_text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


# ---------- 系统配置（单例表，id 固定为 1） ----------
class SystemSetting(Base):
    __tablename__ = "system_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    site_name: Mapped[str] = mapped_column(String(128), default="广东第二师范学院计算机协会")
    footer: Mapped[str | None] = mapped_column(Text, nullable=True)
    icp_info: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # JSON 字段：存储数组更方便改
    ip_blacklist: Mapped[list[str]] = mapped_column(JSON, default=list)
    allowed_hosts: Mapped[list[str]] = mapped_column(JSON, default=list)
    cors_origins: Mapped[list[str]] = mapped_column(JSON, default=list)
    # 社团报名签到开关（社团报名不关联活动，用全局开关控制）
    club_checkin_open: Mapped[bool] = mapped_column(Boolean, default=False)
    # 系统默认 IANA 时区（前端降级回退用）；默认 Asia/Shanghai；NULL 兜底 Asia/Shanghai
    sys_default_timezone: Mapped[str | None] = mapped_column(String(64), nullable=True, default="Asia/Shanghai")
    # 网络配置（接入层 Nginx/Caddy 热重载参考用；实际生效需运维手动重载）
    network_port: Mapped[int] = mapped_column(Integer, default=443)
    network_listen_ip: Mapped[str] = mapped_column(String(64), default="0.0.0.0")
    network_domains: Mapped[list[str]] = mapped_column(JSON, default=list)
    # 博客评论全局开关（关闭后全部文章评论区禁止提交）
    comments_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    # 活动自动归档开关：开启后定时任务将 end_at < 当前 UTC 时间的活动自动置为 archived
    auto_archive_events: Mapped[bool] = mapped_column(Boolean, default=False)
    # 管理员可信来源 IP 白名单（Web 配置，优先于环境变量 ADMIN_TRUSTED_IPS）。
    # 存原始字符串数组（单 IP 内部按 /32、/128 网段匹配）；空列表 = 未配置，
    # 回落读取环境变量 ADMIN_TRUSTED_IPS，环境变量也为空则不限制来源
    admin_trusted_ips: Mapped[list[str]] = mapped_column(JSON, default=list)
    # 全局登录会话空闲超时（分钟）：管理员在后台配置，预设值 [1,2,5,10,15,20,30,60,120]
    # 最大硬性限制 120 分钟（2 小时）；基于 last_active_at 滑动计算，非登录时刻
    session_idle_timeout_minutes: Mapped[int] = mapped_column(Integer, default=30)
    # ---------- 系统初始化向导（Break-Glass 体系） ----------
    # false = 尚未完成初始化：仅 Break-Glass 可登录，普通账号全部拒绝
    # 完成向导后置 true 且永久隐藏向导入口（仅允许手动改库重置）
    system_initialized: Mapped[bool] = mapped_column(Boolean, default=False)
    # 初始化向导完成后永久停用 Break-Glass，防止默认/应急凭据长期暴露（fail-closed）。
    # 灾难恢复需要重新启用时必须显式改库并由运维审批，禁止自动恢复。
    break_glass_disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    # 初始化向导写入的全局基础参数（本地化系统全局默认；用户字段 NULL 时回退此处）
    sys_default_locale: Mapped[str | None] = mapped_column(String(16), nullable=True)   # 如 zh-cn
    sys_default_region: Mapped[str | None] = mapped_column(String(16), nullable=True)   # 如 CN
    sys_default_currency: Mapped[str | None] = mapped_column(String(8), nullable=True)  # ISO-4217 如 CNY
    # 邮件收发模块就绪开关（V0.5.5 §3.3）：false = 后台「邮件与推送」置灰 + 访问页黄横幅；
    # 状态完全由后端配置驱动，前端禁止写死禁用
    mail_system_ready: Mapped[bool] = mapped_column(Boolean, default=False)
    # V0.6.1 需求5：举报审核通知开关（true = 审核完成通知举报人 / 处罚时通知被举报人）
    report_notify_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    # 后端日志语言：auto（跟随机器系统语言）/ zh（强制中文）/ en（强制英文）
    # 后台保存后即时生效，无需重启；前端界面语言由各自的语言包决定，二者独立
    sys_log_language: Mapped[str | None] = mapped_column(String(8), nullable=True, default="auto")


# ---------- 操作日志 ----------
class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    # 操作者展示标识：Break-Glass 应急账号固定为 [BREAK_GLASS_ESCAPE]（user_id 保持 NULL）；
    # 普通账号为 None，展示时回落到 user_id 关联的用户名
    actor: Mapped[str | None] = mapped_column(String(64), nullable=True)
    action: Mapped[str] = mapped_column(String(64))     # 如 "login" / "activity.create"
    target: Mapped[str | None] = mapped_column(String(64), nullable=True)   # 如 "activity:5"
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 产生该审计记录的请求 request id，可据此在应用日志中检索完整请求链路
    request_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True, default=lambda: _request_id_or_none()
    )
    # 同一事务的数据库写操作 trace id（与 db_traces 一一对应，可查看该次写入的全部行级变更）
    trace_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True, default=lambda: current_trace_id()
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


def _request_id_or_none() -> str | None:
    rid = current_request_id()
    return None if rid == "-" else rid


# ---------- 数据库写操作审计（trace id 与写事务一一对应，见 app.core.db_trace） ----------
class DbTrace(Base):
    """一次数据库写操作的上下文：哪个请求 / 谁 / 从哪里发起。

    user_id 不设外键：审计记录须在用户被物理删除后仍然保留。
    """
    __tablename__ = "db_traces"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    trace_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    # request（HTTP 请求）/ background（后台任务、定时任务、启动初始化）
    source: Mapped[str] = mapped_column(String(16), default="request")
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    actor: Mapped[str | None] = mapped_column(String(64), nullable=True)
    method: Mapped[str | None] = mapped_column(String(8), nullable=True)
    path: Mapped[str | None] = mapped_column(String(255), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class DbChangeLog(Base):
    """行级变更：insert 记新值，update 记 [旧值, 新值]，delete 记旧值；敏感字段脱敏。

    bulk_update / bulk_delete（ORM 批量语句）无法逐行展开，记录语句与条件。
    """
    __tablename__ = "db_change_logs"
    __table_args__ = (Index("ix_db_change_logs_table_row", "table_name", "row_pk"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    trace_id: Mapped[str] = mapped_column(String(64), index=True)
    table_name: Mapped[str] = mapped_column(String(64))
    row_pk: Mapped[str | None] = mapped_column(String(128), nullable=True)
    op: Mapped[str] = mapped_column(String(16))
    changes: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # 保留期清理按 created_at 删除
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


# ---------- 网络配置变更历史（最近 5 次） ----------
class NetworkConfigHistory(Base):
    __tablename__ = "network_config_history"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # 快照：变更后的完整网络配置（JSON 存储）
    config_snapshot: Mapped[dict] = mapped_column(JSON)
    change_summary: Mapped[str | None] = mapped_column(String(512), nullable=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


# ---------- 忘记密码申请 ----------
class PasswordResetStatus(str, Enum):
    PENDING = "pending"
    HANDLED = "handled"
    REJECTED = "rejected"


class PasswordResetRequest(Base):
    """访客提交的忘记密码 / 人工审核找回账号申请，管理员审核处理。

    V0.5.8 §5.3 扩展（kind 区分三类）：
    - ``legacy``：旧版 reason 文本申请（V0.5.7 及以前，兼容保留）；
    - ``school``：校内账号人工审核（真实姓名 + 学号必填，选填学院/专业/班级等）；
    - ``external``：社会外部账号人工审核（真实姓名 + 身份证号必填，加密入库、后台脱敏展示）。
    旧密码选填项仅做哈希比对存布尔结果，绝不入库明文。
    """
    __tablename__ = "password_reset_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    contact_email: Mapped[str] = mapped_column(String(128))
    username_hint: Mapped[str | None] = mapped_column(String(128), nullable=True)
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default=PasswordResetStatus.PENDING.value, index=True)
    admin_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    handled_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    handled_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    # ---- V0.5.8 人工审核找回账号扩展 ----
    # 工单类型：legacy / school / external
    kind: Mapped[str] = mapped_column(String(16), default="legacy")
    real_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    student_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # 身份证号（Fernet 加密入库，后台仅脱敏展示，绝不存明文）
    id_card_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    college: Mapped[str | None] = mapped_column(String(64), nullable=True)
    major: Mapped[str | None] = mapped_column(String(64), nullable=True)
    class_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 注册大致时间（用户自述文本，如 "2024 年秋"）
    register_time_hint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 曾经旧密码哈希比对结果：None=未提供，True/False=比对结果（明文只用于瞬时比对，绝不入库）
    old_password_matched: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # 提交时按 username_hint 解析到的账号（辅助审核；可能为 None = 未匹配到）
    matched_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    # 审核通过时执行的动作：send_recovery_code / bind_contact_email
    handled_action: Mapped[str | None] = mapped_column(String(32), nullable=True)
    submit_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)


class EmailChangeStatus(str, Enum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class EmailChangeRequest(Base):
    """更改绑定邮箱人工申请（路径C兜底通道）。

    用户旧邮箱失效且无法通过自助核验（路径B）时提交，管理员审核：
    - 同意：仅打一次性豁免标记 users.allow_manual_email_switch=True，
      最终换绑必须由用户本人在设置页确认提交（管理员绝不直接改邮箱）；
    - 驳回：必填理由，用户端展示并可重新自助操作或再次申请。
    """
    __tablename__ = "email_change_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    old_email: Mapped[str] = mapped_column(String(128))   # 提交时现存绑定邮箱快照
    new_email: Mapped[str] = mapped_column(String(128))   # 用户填写的目标新邮箱
    remark: Mapped[str | None] = mapped_column(Text, nullable=True)  # 申请备注（原邮箱失效原因）
    status: Mapped[EmailChangeStatus] = mapped_column(
        SAEnum(EmailChangeStatus), default=EmailChangeStatus.PENDING, index=True
    )
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    submit_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    fingerprint: Mapped[str | None] = mapped_column(String(128), nullable=True)
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


# ---------- 一次性安全恢复码（V0.5.8 §4：账号兜底找回密钥） ----------
class UserRecoveryCode(Base):
    """用户一次性安全恢复码。

    - 明文仅生成瞬间通过 API 返回一次，库中只存 SHA-256 哈希（高熵随机码，无需 bcrypt）；
    - 一次性使用：找回账号成功即写 ``used_at``，永久失效；
    - 可多次生成（多码并存）、可手动作废（``revoked``/``revoked_at``）；
    - 生成 / 使用 / 作废全部写审计日志。
    """
    __tablename__ = "user_recovery_codes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # 规范化（去分隔符 + 大写）后的 SHA-256 十六进制
    code_sha256: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


# ---------- IP 规则（黑白名单，替代 system_settings.ip_blacklist JSON） ----------
class IpRuleType(str, Enum):
    WHITELIST = "whitelist"   # 可信 IP：豁免网络层限制；绑定账号可自动登录（opt-in）
    BLACKLIST = "blacklist"   # 全站拦截：带违规原因 + 封禁时长（临时倒计时 / 永久）


class IpRule(Base):
    """IP 黑白名单规则，支持单 IP 与 CIDR；白名单可选绑定账号实现自动登录。"""
    __tablename__ = "ip_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    type: Mapped[IpRuleType] = mapped_column(SAEnum(IpRuleType), index=True)
    # 规则原文：单 IP（192.168.1.1）或 CIDR（10.0.0.0/24）；IPv6 同样支持
    rule: Mapped[str] = mapped_column(String(64), index=True)
    # 可选标签（如「办公室」「恶意爬虫 2026-10」）
    label: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # 违规原因（黑名单展示给前端弹窗） / 信任原因（白名单备注）
    reason: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # null = 永久；到期时间（UTC，naive 存储）
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    # 白名单可选：绑定账号 ID，命中时实现可信 IP 自动登录（opt-in）
    bound_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


# ---------- 安全问题（单例表，id 固定为 1） ----------
class SecurityQuestion(Base):
    """紧急恢复用安全问题，所有管理员失能时通过回答问题恢复超级管理员。"""
    __tablename__ = "security_questions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    question: Mapped[str] = mapped_column(String(256))
    # 答案的 bcrypt 哈希（规范化：去首尾空格 + 小写后再哈希），不存明文
    answer: Mapped[str] = mapped_column(String(256))
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ==================== Phase 3 内容 CMS ====================

# ---------- 信息通知/主页公告 ----------
class AnnouncementCategory(str, Enum):
    HOMEPAGE = "homepage"   # 信息通知（弹窗推送 / 投递至用户通知列表）
    HOME = "home"           # 主页公告（官网首页「最新公告」栏目展示）


class Announcement(Base):
    """信息通知 + 主页公告 CMS。

    前端公开接口自动过滤：时间生效中（start_at ≤ now ≤ end_at，空值不限）+ 已启用，
    按 priority 降序展示；过期自动隐藏，无需手动删除。
    """
    __tablename__ = "announcements"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    category: Mapped[AnnouncementCategory] = mapped_column(
        SAEnum(AnnouncementCategory), default=AnnouncementCategory.HOMEPAGE, index=True
    )
    title: Mapped[str] = mapped_column(String(200))
    # 弹窗简短内容（多行文本，前端按纯文本/Markdown 展示，后端做控制字符清洗）
    content: Mapped[str] = mapped_column(Text)
    # 可选跳转链接（http(s):// 或站内 / 开头）
    link: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # 生效时间窗（NULL = 立即生效/永不失效；均以 UTC 存储）
    start_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    end_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    # 优先级：数字越大越优先展示
    priority: Mapped[int] = mapped_column(Integer, default=0)
    # 发布者介绍（可选，公告详情页标题下展示，如「学生会 · 宣传部」）
    publisher_intro: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # 多语言覆盖（V0.6.1 需求4）：{"zh-cn": {"title": ..., "content": ..., "publisher_intro": ...}}
    # 仅白名单 13 语种；公开接口按回退链解析，被覆盖字段跳过 DeepL 自动翻译
    i18n: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)

    # 多媒体/办公文档附件（详情页在线预览）；随公告删除级联清理
    attachments: Mapped[list["AnnouncementAttachment"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin"
    )


class AnnouncementAttachmentKind(str, Enum):
    """附件预览类型：由后端按扩展名/MIME 派生，前端据此选择渲染器。

    OFFICE（Word/Excel/PPT）浏览器无原生渲染能力，按既定决策仅提供下载兜底。
    """
    VIDEO = "video"      # 浏览器原生 <video> 播放
    AUDIO = "audio"      # 浏览器原生 <audio> 播放
    PDF = "pdf"          # 前端 pdf.js 渲染
    OFFICE = "office"    # Word / Excel / PPT：仅下载
    OTHER = "other"


class AnnouncementAttachment(Base):
    """公告附件（announcement_attachments）：视频 / 音频 / PDF / Office 文档。

    文件落在 uploads/announcements/，经静态目录 /uploads 提供（已确认支持
    HTTP Range 206，视频可拖动进度条）。kind 由后端派生，前端不复制白名单。
    """
    __tablename__ = "announcement_attachments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    announcement_id: Mapped[int] = mapped_column(
        ForeignKey("announcements.id", ondelete="CASCADE"), index=True
    )
    # 文件 URL（/uploads/announcements/{filename}）
    url: Mapped[str] = mapped_column(String(512))
    # 用户上传时的原始文件名（展示名 + 溯源）
    original_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    mime: Mapped[str] = mapped_column(String(128))
    size: Mapped[int] = mapped_column(Integer)
    kind: Mapped[AnnouncementAttachmentKind] = mapped_column(
        SAEnum(AnnouncementAttachmentKind), default=AnnouncementAttachmentKind.OTHER, index=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class UserNotifyRead(Base):
    """用户通知已读记录（user_notify_read）：记录哪个用户已读哪条通知。

    (user_id, announcement_id) 唯一；通知列表未读角标 = 生效中且已启用的
    通知数 - 已读记录数。通知删除后由管理接口显式清理对应已读行。
    """
    __tablename__ = "user_notify_reads"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    announcement_id: Mapped[int] = mapped_column(ForeignKey("announcements.id"), index=True)
    read_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)

    __table_args__ = (
        UniqueConstraint("user_id", "announcement_id", name="uq_user_notify_read"),
    )


class UserMessage(Base):
    """站内私信通知（user_messages）：系统事件触发的每用户消息。

    与 Announcement（全站广播，已读靠 user_notify_reads 关联行）不同：
    每行仅属于一个接收用户，is_read 行内标记。由后端业务事件写入
    （如换绑邮箱审核结果），用户端通知抽屉展示并标记已读。
    """
    __tablename__ = "user_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    # 消息类别（业务事件标识，如 email_change；便于后续按类别过滤/扩展）
    kind: Mapped[str] = mapped_column(String(50), default="general", index=True)
    title: Mapped[str] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text)
    # 可选站内跳转链接（/ 开头路径）
    link: Mapped[str | None] = mapped_column(String(512), nullable=True)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


# ---------- 用户自定义徽章（user_badges） ----------
class UserBadge(Base):
    """管理员授予的用户自定义徽章（纯 UI 展示装饰，与权限彻底解耦）。

    - 仅存自定义徽章（badge_type 固定 'custom'，预留扩展）；
    - 系统内置徽章不入库：每次请求按 club_position / role 动态计算（app/core/badges.py）；
    - 单用户最多 3 枚 is_active 自定义徽章（API 层强制）；
    - name 写入前经 nh3 剥除全部 HTML（防 XSS）。
    """
    __tablename__ = "user_badges"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    badge_type: Mapped[str] = mapped_column(String(16), default="custom")
    name: Mapped[str] = mapped_column(String(32))
    emoji: Mapped[str | None] = mapped_column(String(8), nullable=True)
    bg_color: Mapped[str] = mapped_column(String(7), default="#6366f1")
    text_color: Mapped[str] = mapped_column(String(7), default="#ffffff")
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- 富文本内容块（社团介绍等） ----------
class ContentBlock(Base):
    """key 唯一的内容块（社团介绍、招新说明、联系我们等）。

    存原始 Markdown，前端用 Markdown 阅读器渲染。改内容无需重新部署。
    """
    __tablename__ = "content_blocks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    body_md: Mapped[str] = mapped_column(Text)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- 首页 Hero 区块配置（单例表，id 固定为 1） ----------
class HeroConfig(Base):
    """首页 Hero 区块动态配置（软编码，替代前端硬编码）。

    全新部署由启动期 seed 写入默认首页主题；管理员在后台「首页标题管理」修改，
    也可一键恢复默认。文本/按钮/统计卡片的多语言文案以 JSON 按 locale 存储，
    缺失或空串由前端按 i18n 兜底策略回退 zh-CN。
    """
    __tablename__ = "hero_config"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # 背景图 URL（NULL = 无图，前端降级纯色）+ 透明度 0-100 + 磨砂模糊 0-24px
    background_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    background_opacity: Mapped[int] = mapped_column(Integer, default=30)
    background_blur: Mapped[int] = mapped_column(Integer, default=8)
    # 多语言文本：{"zh-cn": {"eyebrow","title","subtitle","description"}, ...}
    texts: Mapped[dict] = mapped_column(JSON, default=dict)
    # 按钮组：[{"id","label":{locale:text},"href","variant","enabled"}]
    buttons: Mapped[list] = mapped_column(JSON, default=list)
    # 统计卡片（最多 4 张）：[{"value":{locale:text},"from":int|null,"label":{locale:text},"enabled"}]
    stats: Mapped[list] = mapped_column(JSON, default=list)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- 全站可运营内容配置（单例表，id 固定为 1） ----------
class SiteConfig(Base):
    """品牌、页脚、联系方式、关于页等可运营内容统一存 JSON。

    前端不再硬编码邮箱、地址、社交链接和社团介绍；管理员在后台「站点内容」
    修改后立即生效。所有内容随同一个数据库迁移，便于备份与灾备恢复。
    """
    __tablename__ = "site_config"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- 成员管理（现任/往届） ----------
class MemberTerm(str, Enum):
    CURRENT = "current"   # 现任
    FORMER = "former"     # 往届


class Member(Base):
    """社团成员信息，区分现任/往届，支持归档、头像上传。"""
    __tablename__ = "members"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(64))
    # 职务（如「会长」「技术部部长」）
    role_title: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 花名册扩展字段（Excel 批量导入；电话/微信仅管理端可见，不进公开接口）
    gender: Mapped[str | None] = mapped_column(String(8), nullable=True)
    grade: Mapped[str | None] = mapped_column(String(32), nullable=True)
    department: Mapped[str | None] = mapped_column(String(64), nullable=True)
    major_class: Mapped[str | None] = mapped_column(String(64), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    wechat: Mapped[str | None] = mapped_column(String(64), nullable=True)
    political_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    is_intl_student: Mapped[bool] = mapped_column(Boolean, default=False)
    term: Mapped[MemberTerm] = mapped_column(
        SAEnum(MemberTerm), default=MemberTerm.CURRENT, index=True
    )
    bio: Mapped[str | None] = mapped_column(Text, nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # 展示顺序：数字越小越靠前；后台可调整
    display_order: Mapped[int] = mapped_column(Integer, default=0, index=True)
    # 归档：前端默认不展示归档成员
    archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


# ---------- 招新信息 ----------
class RecruitmentInfo(Base):
    """招新信息内容 CMS（独立于招新报名数据）。"""
    __tablename__ = "recruitment_infos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text)
    # 目标部门（如「技术部」「策划部」，可选）
    target_dept: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    start_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    end_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


# ---------- 活动报名统计快照 ----------
class ActivityStatistics(Base):
    """已结束活动的报名统计快照。

    活动结束（status=ended）后管理员手动 finalize 时生成；前端只渲染，禁止计算。
    """
    __tablename__ = "activity_statistics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    activity_id: Mapped[int] = mapped_column(
        ForeignKey("activities.id"), unique=True, index=True
    )
    total: Mapped[int] = mapped_column(Integer, default=0)
    pending: Mapped[int] = mapped_column(Integer, default=0)
    approved: Mapped[int] = mapped_column(Integer, default=0)
    rejected: Mapped[int] = mapped_column(Integer, default=0)
    checked_in: Mapped[int] = mapped_column(Integer, default=0)
    generated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


# ---------- 媒体文件统一管理 ----------
class MediaCategory(str, Enum):
    AVATAR = "avatar"    # 用户头像
    MEMBER = "member"    # 成员头像
    COVER = "cover"      # 活动/文章封面
    BLOG = "blog"        # 博客内嵌图片
    MISC = "misc"        # 其他


class MediaFile(Base):
    """统一文件资源记录（avatar/member/cover/blog/misc）。

    实际文件存储于 uploads/{category}/，本表记录元数据供后台统一管理。
    """
    __tablename__ = "media_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    filename: Mapped[str] = mapped_column(String(128), index=True)
    original_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    mime: Mapped[str] = mapped_column(String(64))
    size: Mapped[int] = mapped_column(Integer)
    storage_path: Mapped[str] = mapped_column(String(512))
    uploader_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), nullable=True, index=True
    )
    category: Mapped[MediaCategory] = mapped_column(
        SAEnum(MediaCategory), default=MediaCategory.MISC, index=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


# ==================== Phase 4 博客 CMS ====================

class BlogPostStatus(str, Enum):
    DRAFT = "draft"
    PUBLISHED = "published"
    SCHEDULED = "scheduled"   # 定时发布：scheduled_at 到点后惰性转为 published
    ARCHIVED = "archived"     # 下架归档


class BlogPost(Base):
    """博客文章（Markdown 存储）。

    slug 唯一用于公开 URL；定时发布通过公开接口惰性刷新（scheduled_at ≤ now → published）。
    """
    __tablename__ = "blog_posts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    # 展示用作者名（历史迁移内容无系统账号时使用；为空时回退关联账号 username）
    author_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # 原始 Markdown 正文（存储原文，渲染交给前端 Markdown 阅读器）
    content_md: Mapped[str] = mapped_column(Text)
    excerpt: Mapped[str | None] = mapped_column(String(500), nullable=True)
    cover_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    status: Mapped[BlogPostStatus] = mapped_column(
        SAEnum(BlogPostStatus), default=BlogPostStatus.DRAFT, index=True
    )
    # 首次发布时间（手工发布或定时到点时写入）
    published_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    # 定时发布时间（仅 status=scheduled 时有意义）
    scheduled_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    author_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    # 是否允许评论（Phase 5 评论系统读取此开关 + 全局开关共同决定）
    allow_comments: Mapped[bool] = mapped_column(Boolean, default=True)
    # ---- 博客 4 项统计指标（冗余计数字段，用于列表/详情展示） ----
    # 点赞数
    like_count: Mapped[int] = mapped_column(Integer, default=0)
    # 评论数（含用户已删除 + 管理员已屏蔽的全部行数；与前端展示数可不一致）
    comment_count: Mapped[int] = mapped_column(Integer, default=0)
    # 转发/分享次数（仅计数器，不存储分享者身份）
    share_count: Mapped[int] = mapped_column(Integer, default=0)
    # 收藏数
    favourite_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    author: Mapped["User"] = relationship(lazy="joined")
    tags: Mapped[list["BlogTag"]] = relationship(
        secondary="blog_post_tags", lazy="selectin"
    )
    # 文章删除时级联清理评论（ORM 级联；SQLite 未开外键 pragma，不能依赖 DB CASCADE）
    comments: Mapped[list["Comment"]] = relationship(cascade="all, delete-orphan")


class BlogTag(Base):
    """博客标签：文章多标签绑定，前端按标签筛选。"""
    __tablename__ = "blog_tags"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    slug: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class BlogPostTag(Base):
    """文章-标签绑定表（联合主键，级联清理）。"""
    __tablename__ = "blog_post_tags"

    post_id: Mapped[int] = mapped_column(
        ForeignKey("blog_posts.id", ondelete="CASCADE"), primary_key=True
    )
    tag_id: Mapped[int] = mapped_column(
        ForeignKey("blog_tags.id", ondelete="CASCADE"), primary_key=True
    )


class CommentStatus(str, Enum):
    """旧枚举（已弃用，仅保留兼容旧库 status 列；新代码使用 is_deleted/is_hidden）。
    迁移回填：VISIBLE→(F,F) / USER_DELETED→(T,F) / ADMIN_REMOVED→(F,T)
    """
    VISIBLE = "visible"
    USER_DELETED = "user_deleted"
    ADMIN_REMOVED = "admin_removed"


class Comment(Base):
    """博客评论（双布尔软删除 + 管理员可物理删除）。

    访客可匿名以「昵称 + 内容」提交；登录用户提交时关联账号（user_id），
    公开展示其头像与主页链接、昵称以账号显示名为准（防冒名）。
    提交 IP 完整存储仅后台可见，公开接口只返回属地（国家/省份粒度）与设备类别。

    软删除矩阵：
    - is_deleted=True  → 用户自删（公开列表不可见，后台留存）
    - is_hidden=True   → 管理员屏蔽（公开列表不可见，后台留存）
    - 两者可独立为 True（一条评论可被用户删后再被管理员屏蔽）
    - 物理删除 = 管理员确认后 DELETE 数据库行（不可逆）
    """
    __tablename__ = "comments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("blog_posts.id"), index=True)
    # 登录用户发表时关联账号；匿名访客为空
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), nullable=True, index=True
    )
    # 预加载作者（列表分页时批量取头像 / 用户名，避免 N+1）
    author_user: Mapped["User | None"] = relationship(lazy="selectin")
    author_name: Mapped[str] = mapped_column(String(64))
    content: Mapped[str] = mapped_column(Text)
    # 提交者完整 IP：仅后台管理员可见，公开接口绝不返回
    submit_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # IP 属地：中文 ip2region / 英文 GeoLite2，前端按语言渲染；
    # "local"=本机回环，"intranet"=校园内网（特殊枚举由前端 i18n 渲染）
    location_zh: Mapped[str | None] = mapped_column(String(128), nullable=True)
    location_en: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # 设备类别（app.utils.device.DEVICE_CATEGORIES），提交时由 User-Agent 解析；不存原始 UA
    device: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # 用户自删标记（软删除）：公开列表过滤 is_deleted=false
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    # 管理员屏蔽标记（软删除）：公开列表过滤 is_hidden=false
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


# ==================== Phase 9 项目展示 CMS ====================

class ProjectStatus(str, Enum):
    DRAFT = "draft"
    PUBLISHED = "published"
    ARCHIVED = "archived"   # 下架归档（不再对外展示）


class Project(Base):
    """项目展示（Markdown 详情存储）：前台 /projects 列表与详情页数据源。

    slug 唯一用于公开 URL；tech_stack / screenshots 为 JSON 数组；
    列表按 year 降序 + id 升序展示（与原 markdown 排序语义一致）。
    """
    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    slug: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    # 列表卡片短描述（详情正文为 content_md）
    description: Mapped[str] = mapped_column(String(500), default="")
    # 技术栈标签数组（如 ["Next.js", "React"]）
    tech_stack: Mapped[list] = mapped_column(JSON, default=list)
    github_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    demo_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # 截图 URL 数组
    screenshots: Mapped[list] = mapped_column(JSON, default=list)
    # 完成年份（列表分组/排序用）
    year: Mapped[int] = mapped_column(Integer, index=True)
    # 项目负责人（展示名，可空）
    leader: Mapped[str] = mapped_column(String(64), default="")
    content_md: Mapped[str] = mapped_column(Text)
    status: Mapped[ProjectStatus] = mapped_column(
        SAEnum(ProjectStatus), default=ProjectStatus.DRAFT, index=True
    )
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ==================== 主题系统（管理员可上传/启停/排序，无需改前端代码） ====================

class ThemeLayout(str, Enum):
    """主题排版骨架：microsoft=两栏（左导航+右内容）；apple=三栏（分组/子项/内容）。"""
    MICROSOFT = "microsoft"
    APPLE = "apple"


class Theme(Base):
    """界面主题（CSS 变量包 + 布局骨架）。

    - key 唯一（default / apple / 自定义如 festival-spring），User.theme 引用此 key；
    - css_vars / dark_vars 为 JSON 对象 {"--background": "60 9% 97.8%"}：
      键须 ^--[a-z0-9-]+$，值禁止 url(/expression(/</javascript:（schema 层校验）；
    - dark_vars 为 NULL 时暗色模式沿用基础 .dark 变量；
    - 软删除后由定时任务 30 天物理清除。
    """
    __tablename__ = "themes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(64))
    layout: Mapped[ThemeLayout] = mapped_column(
        SAEnum(ThemeLayout), default=ThemeLayout.MICROSOFT
    )
    # 亮色 CSS 变量包（注入 documentElement.style）
    css_vars: Mapped[dict] = mapped_column(JSON, default=dict)
    # 暗色 CSS 变量包（仅 dark 模式注入；NULL = 沿用基础暗色变量）
    dark_vars: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ==================== Phase 6 登录体系：第三方 OAuth + SSO + 实名验证 ====================

class OAuthProvider(str, Enum):
    GITHUB = "github"
    MICROSOFT = "microsoft"
    APPLE = "apple"
    GOOGLE = "google"


class OAuthAccount(Base):
    """第三方登录绑定：provider + openid 唯一，防止重复绑定。

    raw_profile 存第三方返回的原始资料（JSON），供后台排查；不向前端展示。
    """
    __tablename__ = "oauth_accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    provider: Mapped[OAuthProvider] = mapped_column(SAEnum(OAuthProvider), index=True)
    # 第三方平台的唯一用户标识（GitHub/Microsoft/Google 数字 id 或 Apple sub）
    openid: Mapped[str] = mapped_column(String(128))
    raw_profile: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class LoginChannel(Base):
    """第三方登录渠道配置（每 provider 一行）：开关 + 凭据。

    client_secret 使用 Fernet 对称加密存储（密钥派生自 JWT_SECRET_KEY），
    接口永不回传明文；Apple 渠道 secret 支持 .p8 签发的 JWT 私钥文本。
    """
    __tablename__ = "login_channels"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    provider: Mapped[OAuthProvider] = mapped_column(SAEnum(OAuthProvider), unique=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    client_id: Mapped[str | None] = mapped_column(String(256), nullable=True)
    client_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 回调地址留空 = 自动按请求 host 生成 /api/oauth/{provider}/callback
    redirect_uri: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # 预留扩展配置（如 Apple team_id/key_id、Microsoft tenant）
    config: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime, default=utcnow, onupdate=utcnow
    )


class SsoClient(Base):
    """自建 SSO 授权服务器的受信应用。

    client_secret 仅创建/重置时明文返回一次，库中存 bcrypt 哈希；
    redirect_uris 为 JSON 数组，授权时严格精确匹配。
    """
    __tablename__ = "sso_clients"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    client_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    client_secret_hash: Mapped[str] = mapped_column(String(256))
    name: Mapped[str] = mapped_column(String(128))
    redirect_uris: Mapped[list] = mapped_column(JSON, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class RealnameStatus(str, Enum):
    PENDING = "pending"      # 待审核
    APPROVED = "approved"    # 已通过（用户 realname_verified=True）
    REJECTED = "rejected"    # 已拒绝（note 记原因，可重新提交）


class RealnameRequest(Base):
    """实名验证申请：学号 + 真实姓名 + 手机号 + 可选凭证图片。

    审核通过时同步更新 User（student_id/real_name/phone + realname_verified）。
    """
    __tablename__ = "realname_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(32))
    real_name: Mapped[str] = mapped_column(String(64))
    phone: Mapped[str] = mapped_column(String(32))
    # 凭证图片 URL（学生证/校园卡照片，可选）
    evidence_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    status: Mapped[RealnameStatus] = mapped_column(
        SAEnum(RealnameStatus), default=RealnameStatus.PENDING, index=True
    )
    # 拒绝原因（管理员填写）
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    submitted_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    reviewed_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )


# ==================== Phase 8 Memo 碎片笔记 ====================
# 业务边界：与 Blog（正式长文）、Document（多人协作文档）、Activity 并列独立。
# 三张数据表（memo / blog_post / document）不可互相替代。
#
# 全局标签池 `tags` 与 Memo / Document / Activity 共享；本期内 Document/Activity 暂未实装，
# 表结构与原生引用一致，所有新模块的标签写入同一池；旧 BlogTag 兼容历史数据，后续迁移专题处理。

# ---------- 全局共享标签池 ----------
class TagScope(str, Enum):
    """标签作用域：标识哪些模块在使用该标签。
    多模块共用同一标签时按 set 求并集；前端按需聚合展示。
    """
    MEMO = "memo"
    DOCUMENT = "document"
    ACTIVITY = "activity"


class Tag(Base):
    """全站共享标签池（与 Blog/Document/Activity/Memo 共享）；不区分模块，全局唯一。
    历史 BlogTag 保留以兼容 blog_posts / blog_post_tags；后续迁移专题处理。
    """
    __tablename__ = "tags"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # 标签显示名：用户输入原文（保留大小写 / 空格 / 中文 / Emoji）
    name: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    # URL slug：小写化 + 去特殊字符；通过 #TagName 自动懒创建时由后端从 name 派生
    slug: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    # 使用该标签的模块集合（JSON 列表，便于跨模块筛选时聚合查询）
    scopes: Mapped[list[str]] = mapped_column(JSON, default=list)
    # 全站公共基线字段
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)


# ---------- Memo 主体 ----------
class MemoVisibility(str, Enum):
    """可见性枚举：
    - public：所有人可见（含匿名访客），可被公开分享
    - member_only：仅已登录用户可见
    - private：仅作者本人可见（含后台管理员也不可见，隐私优先级最高）
    """
    PUBLIC = "public"
    MEMBER_ONLY = "member_only"
    PRIVATE = "private"


class Memo(Base):
    """碎片笔记主表（Markdown 存储；轻量随手想法，与 Blog/Document 不可互相替代）。

    公共基线字段：id / created_at / updated_at / deleted_at / tenant_id
    - deleted_at 软删除基线；archived 独立归档布尔（归档内容不在主时间线展示）
    - 归档 ≠ 删除；归档页专门浏览，删除走 deleted_at
    """
    __tablename__ = "memos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # Markdown 原文（前端 MarkdownRenderer 渲染；后端存储原文便于检索 / 版本对比）
    content_md: Mapped[str] = mapped_column(Text)
    # 预渲染消毒 HTML（端点按需生成写入，列表查询时按需补）
    content_html: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 可见性：public / member_only / private
    visibility: Mapped[MemoVisibility] = mapped_column(
        SAEnum(MemoVisibility), default=MemoVisibility.PUBLIC, index=True
    )
    # 归档；true 时不在主时间线展示，归档页专门浏览
    archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    # 公开分享 slug（可选；null = 未生成）；命中 slug 即可匿名访问（仅限 public）
    share_slug: Mapped[str | None] = mapped_column(
        String(64), nullable=True, unique=True, index=True
    )
    # 点赞数 / 收藏数冗余字段（数据源在关联表；此处用于排序与列表展示）
    like_count: Mapped[int] = mapped_column(Integer, default=0)
    favorite_count: Mapped[int] = mapped_column(Integer, default=0)
    # 评论数（本期评论为预留接口骨架，计数仍写入）
    comment_count: Mapped[int] = mapped_column(Integer, default=0)
    # 转发/分享次数（仅计数器，不存储分享者身份）
    share_count: Mapped[int] = mapped_column(Integer, default=0)
    # 作者（外键：作者账号被删除时禁止物理删除 memo，置 author_id 为 NULL）
    author_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # 后台下架标记（admin_removed）；与 deleted_at 区分，下架可恢复，删除不可
    admin_removed: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    # 后台下架原因（写 audit 同步）
    admin_removed_reason: Mapped[str | None] = mapped_column(String(512), nullable=True)
    admin_removed_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    admin_removed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    # 公共基线字段（一致遵循）
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    tenant_id: Mapped[int] = mapped_column(Integer, default=1, index=True)

    author: Mapped["User"] = relationship(foreign_keys=[author_id], lazy="joined")
    tags: Mapped[list["Tag"]] = relationship(
        secondary="memo_tag_links", lazy="selectin"
    )
    versions: Mapped[list["MemoVersion"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin",
        order_by="MemoVersion.version_no.desc()"
    )
    attachments: Mapped[list["MemoAttachment"]] = relationship(
        cascade="all, delete-orphan", lazy="selectin"
    )


class MemoVersion(Base):
    """Memo 版本快照：每次编辑保存一条历史；支持浏览历史版本、回滚（回滚=产生新版本）。

    独立表 `memo_version`；保留原文便于 diff / 回滚；HTML 仅作为查询时的快速参考。
    """
    __tablename__ = "memo_versions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    memo_id: Mapped[int] = mapped_column(
        ForeignKey("memos.id", ondelete="CASCADE"), index=True
    )
    # 递增版本号（同一 memo 内单调递增）；新版覆盖编辑时+1
    version_no: Mapped[int] = mapped_column(Integer, index=True)
    # 编辑时的内容快照
    content_md: Mapped[str] = mapped_column(Text)
    # 编辑原因（可选；前端回滚时强制要求原因）
    edit_note: Mapped[str | None] = mapped_column(String(256), nullable=True)
    # 编辑者（NULL = 系统回滚 / 自动版本）
    editor_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # 编辑时的可见性快照（便于回滚时连同可见性一起回滚）
    visibility: Mapped[MemoVisibility] = mapped_column(SAEnum(MemoVisibility))

    # 公共基线字段
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    tenant_id: Mapped[int] = mapped_column(Integer, default=1, index=True)

    editor: Mapped["User"] = relationship(foreign_keys=[editor_id])

    __table_args__ = (
        UniqueConstraint("memo_id", "version_no", name="uq_memo_version_no"),
    )


class MemoTag(Base):
    """Memo-Tag 多对多关联表；独立表便于扩展（与 Blog 的 blog_post_tags 风格一致）。"""
    __tablename__ = "memo_tag_links"

    memo_id: Mapped[int] = mapped_column(
        ForeignKey("memos.id", ondelete="CASCADE"), primary_key=True
    )
    tag_id: Mapped[int] = mapped_column(
        ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class MemoLike(Base):
    """点赞：联合主键 (memo_id, user_id)；同人对同条只能点赞一次。"""
    __tablename__ = "memo_likes"

    memo_id: Mapped[int] = mapped_column(
        ForeignKey("memos.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class MemoFavorite(Base):
    """收藏：联合主键 (memo_id, user_id)。"""
    __tablename__ = "memo_favorites"

    memo_id: Mapped[int] = mapped_column(
        ForeignKey("memos.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class MemoAttachment(Base):
    """Memo 附件：支持多张图片 + 文件附件；走对象存储适配器（uploads/）。

    引用统一资源管理；删除 Memo 时随父级联清理。
    """
    __tablename__ = "memo_attachments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    memo_id: Mapped[int] = mapped_column(
        ForeignKey("memos.id", ondelete="CASCADE"), index=True
    )
    # 文件 URL（/uploads/...）；可指向 memos 子目录
    url: Mapped[str] = mapped_column(String(512))
    # 原始文件名（用户上传时的 name，方便在日志里溯源）
    original_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    mime: Mapped[str] = mapped_column(String(64))
    size: Mapped[int] = mapped_column(Integer)
    # 附件类型：image / file（图片走 Markdown 自动插入；文件生成可下载链接）
    kind: Mapped[str] = mapped_column(String(16), default="file")

    # 公共基线字段
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    tenant_id: Mapped[int] = mapped_column(Integer, default=1, index=True)


# ==================== 后台异步任务（通用基础设施） ====================

class BackgroundTaskCategory(str, Enum):
    """后台任务类别（可扩展）。"""
    DB_EXPORT = "db_export"
    SYSTEM_RESET = "system_reset"   # V0.5.7 系统重置（强制备份→全清→回到初始化态）


class BackgroundTaskStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    SUCCESS = "success"
    FAILED = "failed"


class BackgroundTask(Base):
    """后台异步任务记录（持久化；进程重启记录不丢，禁止仅内存存储）。

    设计要点：
    - 任务行本身即「通知中心」的后台任务通知数据源（数据同源）：
      状态/进度变更直接体现在本行，通知中心与悬浮弹窗都读本表；
    - 通知不自动消失：用户手动关闭 = 置 dismissed_at；未关闭的记录刷新后仍可见；
    - 进程重启时，启动流程把残留 pending/running 记录标记为 failed（中断）。
    """
    __tablename__ = "background_tasks"

    # UUID 字符串主键（对外暴露 task_id）
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str] = mapped_column(String(128))
    category: Mapped[BackgroundTaskCategory] = mapped_column(
        SAEnum(BackgroundTaskCategory), index=True
    )
    status: Mapped[BackgroundTaskStatus] = mapped_column(
        SAEnum(BackgroundTaskStatus), default=BackgroundTaskStatus.PENDING, index=True
    )
    # 进度 0-100；失败时保持当前进度不回退
    progress: Mapped[int] = mapped_column(Integer, default=0)
    # 当前状态文字（如「调用 pg_dump 开始转储全部数据表」）；失败时写错误详情
    message: Mapped[str] = mapped_column(String(512), default="")
    # 成功：{"filename": ..., "path": ..., "size_bytes": ...}；失败：{"error": ...}
    result_payload: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    # 创建者（Break-Glass 无 user_id → NULL，与审计约定一致）
    created_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # 用户手动关闭时间；NULL = 仍在通知中心/悬浮弹窗可见
    dismissed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)


# ==================== Module D：系统基础数据（学院/年级/专业/班级） ====================
# 全部数据库存储、后台管理员维护；前端禁止硬编码任何学院/专业文本。
# 软禁用规则：is_disabled=1 后前端下拉不再出现，历史数据保留；不提供物理删除。

class SysCollege(Base):
    """学院表（系统基础数据）。"""
    __tablename__ = "sys_college"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    college_name: Mapped[str] = mapped_column(String(128))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_disabled: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class SysGrade(Base):
    """年级表（入学 4 位年份，如 2024）。"""
    __tablename__ = "sys_grade"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    grade_year: Mapped[int] = mapped_column(Integer)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_disabled: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class SysMajor(Base):
    """专业表（归属学院）。"""
    __tablename__ = "sys_major"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    college_id: Mapped[int] = mapped_column(ForeignKey("sys_college.id"), index=True)
    major_name: Mapped[str] = mapped_column(String(128))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_disabled: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class SysClass(Base):
    """班级表（仅用于学校身份验证严格校验；社团报名不依赖本表，兼容未录入新生）。"""
    __tablename__ = "sys_class"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    college_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_college.id"), nullable=True, index=True
    )
    grade_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_grade.id"), nullable=True, index=True
    )
    major_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_major.id"), nullable=True, index=True
    )
    class_suffix: Mapped[str | None] = mapped_column(String(8), nullable=True)
    display_name: Mapped[str] = mapped_column(String(128))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_disabled: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ==================== Module D：学校身份人工验证 ====================

class SchoolVerifyStatus(str, Enum):
    """学校身份验证申请状态（String 列存储小写 value，避免 SAEnum 枚举名存储差异）。"""
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class UserSchoolVerifyApplication(Base):
    """学校身份验证申请表：保存全部申请历史（含驳回记录），审核通过才写 users 主表。

    流转：未提交 →（用户提交）pending →（管理员）approved / rejected；
    rejected 允许重新提交；pending 期间禁止重复提交。
    """
    __tablename__ = "user_school_verify_applications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(32))
    college_id: Mapped[int] = mapped_column(ForeignKey("sys_college.id"))
    major_id: Mapped[int] = mapped_column(ForeignKey("sys_major.id"))
    grade_id: Mapped[int] = mapped_column(ForeignKey("sys_grade.id"))
    class_id: Mapped[int] = mapped_column(ForeignKey("sys_class.id"))
    remark: Mapped[str | None] = mapped_column(Text, nullable=True)
    attach_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    admin_remark: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


# ==================== Module D：社团报名（club_apply_record） ====================
# 重要隔离规则：社团报名 ≠ 学校身份验证；报名不自动开通 identity_school_verified。

class ClubApplyStatus(str, Enum):
    """社团报名状态（String 列存储小写 value）。"""
    PENDING = "pending"
    ACCEPT = "accept"
    REJECT = "reject"


class ClubApplyRecord(Base):
    """社团报名记录表（账号内报名 + V0.5.9 起访客免注册报名；区别于公开表单的 Registration）。

    - ID 字段（college_id/major_id）用于后端合法性校验；
    - 同时保留文本字段（college/major/class）用于报表导出；
    - 报名主体仅限本校在读学生（applicant_type 固定为 school）；
      学号做 11 位数字 + 后端年份区间校验。
    """
    __tablename__ = "club_apply_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # 回执码（与 Registration 共用 GDUECA-XXXXXXXX 空间，公开查询进度用）；
    # 存量记录由启动迁移回填，故列定义可空
    receipt_code: Mapped[str | None] = mapped_column(
        String(20), unique=True, index=True, nullable=True
    )
    # V0.5.9 需求5：访客免注册报名无账号，user_id 可空（NULL = 访客提交）
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), index=True, nullable=True
    )
    real_name: Mapped[str] = mapped_column(String(64))
    phone: Mapped[str] = mapped_column(String(32))
    email: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # 报名主体：仅限本校在读学生（school）；校外社会报名通道已移除
    applicant_type: Mapped[str] = mapped_column(String(16), index=True)
    student_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # —— ID 字段（校验用） ——
    college_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_college.id"), nullable=True, index=True
    )
    major_id: Mapped[int | None] = mapped_column(
        ForeignKey("sys_major.id"), nullable=True, index=True
    )
    enroll_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    class_suffix: Mapped[str | None] = mapped_column(String(8), nullable=True)
    # —— 文本字段（报表导出用；class 由后端拼接生成，用户不可直接编辑） ——
    college: Mapped[str | None] = mapped_column(String(128), nullable=True)
    major: Mapped[str | None] = mapped_column(String(128), nullable=True)
    class_: Mapped["str | None"] = mapped_column("class", String(128), nullable=True)
    # 意向部门（JSON 数组）
    departments: Mapped[list] = mapped_column(JSON, default=list)
    intro: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    admin_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


class ClubDepartment(Base):
    """报名意向部门选项（V0.6.0 Issue6：从前端硬编码改为后台动态维护）。

    - 报名记录 departments 仅存提交时的文本快照，改名/删除不影响历史报名；
    - name_zh / name_en 双语：前端按 locale 选择展示（其他语言回落英文）；
    - 停用后前端不再展示，已提交记录不受影响。
    """
    __tablename__ = "club_departments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name_zh: Mapped[str] = mapped_column(String(64))
    name_en: Mapped[str] = mapped_column(String(64))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class FriendLink(Base):
    """友链（/friends 页面数据源，后台可增删改与启停）。

    - category：campus（校内部门/组织）/ community（技术社区/开源伙伴）；
    - 中英双语字段：中文 locale 用 name_zh/description_zh，其他语言回落英文；
    - url 唯一，避免同一站点重复占位；logo_url 可选，为空时前端用首字字块；
    - enabled=false 时前台不展示，后台仍保留记录。
    """
    __tablename__ = "friend_links"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name_zh: Mapped[str] = mapped_column(String(64))
    name_en: Mapped[str] = mapped_column(String(64))
    description_zh: Mapped[str] = mapped_column(String(300), default="")
    description_en: Mapped[str] = mapped_column(String(300), default="")
    url: Mapped[str] = mapped_column(String(512), unique=True, index=True)
    logo_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    category: Mapped[str] = mapped_column(String(16), default="campus", index=True)
    tag: Mapped[str] = mapped_column(String(16), default="")
    # 0-4，前端字块渐变配色索引
    accent: Mapped[int] = mapped_column(Integer, default=0)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


# ---------- V0.6.1 需求5：举报记录 ----------
class ReportType(str, Enum):
    USER = "user"   # 用户主页
    BLOG = "blog"   # 博客文章
    POST = "post"   # 说说（动态 / Memo）


class ReportStatus(str, Enum):
    PENDING = "pending"     # 待审核
    APPROVED = "approved"   # 已通过（举报成立，已执行处罚）
    REJECTED = "rejected"   # 已驳回


class Report(Base):
    """用户举报记录（reports）：访客 / 登录用户提交，后台审核中心处理。

    - reporter_user_id 可为 NULL（匿名举报，仅记录来源 IP 用于防刷与隐私隔离）；
    - 被举报用户无法查看举报人信息：举报人字段仅对具备 review.reports 权限的
      管理员输出，不对被举报对象暴露；
    - 防刷：同举报人（登录）/ 同 IP（匿名）对同一资源仅允许一条 pending 记录。
    """
    __tablename__ = "reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    report_type: Mapped[ReportType] = mapped_column(SAEnum(ReportType), index=True)
    # 被举报资源 ID：user=用户 id；blog=博客 id；post=说说(Memo) id
    target_id: Mapped[int] = mapped_column(Integer, index=True)
    # 举报人：匿名提交为 NULL
    reporter_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id"), nullable=True, index=True
    )
    # 举报人来源 IP（匿名防重 / 审计用；不对被举报对象暴露）
    reporter_ip: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[ReportStatus] = mapped_column(
        SAEnum(ReportStatus), default=ReportStatus.PENDING, index=True
    )
    admin_comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 审核通过的处罚动作标识（warning / hide_profile / ban_temp / hide_content）
    penalty: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # 审核管理员 ID
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)


# ---------- 网页 AI 桌宠 ----------
class PetUserState(Base):
    """用户级桌宠状态：AI 封禁到期时间（封禁只影响宠物，不影响站点正常使用）。"""
    __tablename__ = "pet_user_states"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    ai_banned_until: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class PetInstance(Base):
    """一只网页宠物实例（最多 3 只/用户）。

    pet_key 是实例标识（slot），character_key 是当前角色；切换角色保留实例位置与设置，
    对话按 character_key 区分，所以换回旧角色可以继续旧对话。
    """
    __tablename__ = "pet_instances"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    character_key: Mapped[str] = mapped_column(String(32), default="big-fish")
    display_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    position_x: Mapped[float] = mapped_column(Float, default=0.98)
    position_y: Mapped[float] = mapped_column(Float, default=0.98)
    order_index: Mapped[int] = mapped_column(Integer, default=0)
    auto_walk: Mapped[bool] = mapped_column(Boolean, default=True)
    collapsed: Mapped[bool] = mapped_column(Boolean, default=False)
    hidden: Mapped[bool] = mapped_column(Boolean, default=False)
    anger: Mapped[int] = mapped_column(Integer, default=0)
    affinity: Mapped[int] = mapped_column(Integer, default=0)
    warnings: Mapped[int] = mapped_column(Integer, default=0)
    pats: Mapped[int] = mapped_column(Integer, default=0)
    pokes: Mapped[int] = mapped_column(Integer, default=0)
    chat_seconds: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    __table_args__ = (Index("ix_pet_instances_user_order", "user_id", "order_index"),)


class PetConversation(Base):
    """一只宠物 + 一个角色的会话；同一角色可有多个会话，旧会话保留。"""
    __tablename__ = "pet_conversations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    pet_id: Mapped[int] = mapped_column(ForeignKey("pet_instances.id"), index=True)
    character_key: Mapped[str] = mapped_column(String(32), default="big-fish")
    title: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)


class PetMessage(Base):
    """聊天消息；deleted_by_user=True 只是前台隐藏，管理员审计仍可见。"""
    __tablename__ = "pet_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("pet_conversations.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    role: Mapped[str] = mapped_column(String(16), default="user")  # user / assistant
    content: Mapped[str] = mapped_column(Text, default="")
    # 历史缩略图：[{"name","mime","base64","width","height"}]；原图不落库。
    images: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    token_count: Mapped[int] = mapped_column(Integer, default=0)
    safety: Mapped[str] = mapped_column(String(32), default="ok")
    deleted_by_user: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class PetMemory(Base):
    """长期记忆：摘要/偏好/重要事件，或用户收藏/自动标记的宝贵聊天片段。"""
    __tablename__ = "pet_memories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    pet_id: Mapped[int] = mapped_column(ForeignKey("pet_instances.id"), index=True)
    character_key: Mapped[str] = mapped_column(String(32), default="big-fish")
    kind: Mapped[str] = mapped_column(String(32), default="summary")  # summary / favorite / auto
    content: Mapped[str] = mapped_column(Text, default="")
    importance: Mapped[int] = mapped_column(Integer, default=1)
    source_message_id: Mapped[int | None] = mapped_column(
        ForeignKey("pet_messages.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class PetWarning(Base):
    """宠物安全警告：辱骂、敏感问题强行回答等审计记录。"""
    __tablename__ = "pet_warnings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    pet_id: Mapped[int] = mapped_column(ForeignKey("pet_instances.id"), index=True)
    conversation_id: Mapped[int | None] = mapped_column(
        ForeignKey("pet_conversations.id"), nullable=True
    )
    message_id: Mapped[int | None] = mapped_column(ForeignKey("pet_messages.id"), nullable=True)
    reason: Mapped[str] = mapped_column(String(64), default="abuse")
    severity: Mapped[int] = mapped_column(Integer, default=1)
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)


class PetQuota(Base):
    """按自然日统计的请求 / token 用量；管理员和社团成员不走额度限制。"""
    __tablename__ = "pet_quotas"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    day: Mapped[str] = mapped_column(String(10), index=True)  # YYYY-MM-DD（Asia/Shanghai）
    requests: Mapped[int] = mapped_column(Integer, default=0)
    tokens: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_pet_quota_user_day"),)


class PetFriendship(Base):
    """宠物两两之间的好感度（三只宠物 = 三对关系）。"""
    __tablename__ = "pet_friendships"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    pet_a_id: Mapped[int] = mapped_column(ForeignKey("pet_instances.id"), index=True)
    pet_b_id: Mapped[int] = mapped_column(ForeignKey("pet_instances.id"), index=True)
    points: Mapped[int] = mapped_column(Integer, default=0)
    last_together_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, onupdate=utcnow)

    __table_args__ = (
        UniqueConstraint("user_id", "pet_a_id", "pet_b_id", name="uq_pet_friendship_pair"),
    )


class PetMcpCredential(Base):
    """管理员创建的外部 MCP 接入凭据（只存 sha256，不存明文）。"""
    __tablename__ = "pet_mcp_credentials"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    admin_user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    label: Mapped[str] = mapped_column(String(80), default="")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    scopes: Mapped[list | None] = mapped_column(JSON, nullable=True)
    rate_limit_per_min: Mapped[int] = mapped_column(Integer, default=60)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
