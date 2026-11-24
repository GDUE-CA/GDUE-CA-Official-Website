"""模块级权限矩阵与 require_permission 依赖。

7 个后台模块 × view / manage 两个动作；角色默认矩阵严格对齐既有
require_role 依赖分布，可按账号通过 users.permission_overrides 覆盖
（override 为该模块的完整动作列表，可增可减，null 模块键回落角色默认）。

硬门槛不下放：删除活动仍需 ADMIN 角色；账号创建 / 删除 / 改角色 / 重置密码
仍需 SUPER_ADMIN（见各 API 模块内 require_role 调用）。
"""
from enum import Enum

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import Role, _authenticate, is_admin_tier
from app.db.session import get_db


class PermAction(str, Enum):
    VIEW = "view"
    MANAGE = "manage"


ALL_ACTIONS = ("view", "manage")

# 合法模块集合（覆盖 overrides 时用于拒绝未知模块键）
# 现有 7 模块 + CMS 扩展 14 模块（13 内容/安全/登录/统计 + audit_logs）
PERMISSION_MODULES = (
    "dashboard",
    "activities",
    "review.registrations",
    "review.bugs",
    "review.resets",
    "review.emails",   # 更改绑定邮箱人工申请审核
    "review.school",   # 学校身份人工验证审核（Module D）
    "review.reports",  # V0.6.1 需求5：用户举报审核（仅审核权限管理员可访问）
    "settings",
    "users",
    # ---------- CMS 扩展 ----------
    "announcements",   # 信息通知 + 主页公告
    "content",         # 社团介绍/招新信息等富文本内容块
    "members",         # 成员管理（现任/往届/归档）
    "recruitment",     # 招新信息 + 报名名单
    "blog",            # 博客文章
    "blog_tags",       # 博客标签
    "projects",        # 项目展示 CMS
    "themes",          # 界面主题（CSS 变量包 + 布局骨架，manage 可上传/启停/删除）
    "comments",        # 评论管理（软删除/下架）
    "media",           # 文件资源统一管理
    "security",        # IP 黑白名单 + 监听配置（manage 仅 super_admin）
    "oauth",           # 第三方登录渠道配置（manage 仅 super_admin）
    "sso",             # SSO 受信应用配置（manage 仅 super_admin）
    "realname",        # 账号实名状态管理（manage 仅 super_admin）
    "stats",           # 数据统计
    "audit_logs",      # 操作日志
    # ---------- Phase 8 Memo 碎片笔记 ----------
    "memo",            # Memo 后台管理（浏览全部 / 下架 / 恢复）；普通成员 view 仅自己可见范围
    # ---------- 用户徽章管理（纯展示装饰，与鉴权解耦） ----------
    "badges",          # 用户自定义徽章的增删改与排序
    # ---------- 角色管理（V0.5.5 §3.2） ----------
    "roles",           # 角色定义查看 + 用户权限覆盖矩阵管理（manage 仅 super_admin）
    # ---------- V0.5.7 系统重置（最高危操作；仅 super_admin，BG 应急账号旁路） ----------
    "system_reset",
    # ---------- V0.5.8 安全问题预设题库 ----------
    "security_questions",
)

# 角色默认矩阵：module -> role -> 允许的动作集合（member 无后台权限，不列出）
# 约定：super_admin 恒全通过（has_permission 短路）；admin 对内容类 view+manage，
# 对安全/登录/实名类仅 view（manage 留给 super_admin）；editor 对内容类 view+manage，其余 view。
ROLE_DEFAULTS: dict[str, dict[Role, set[str]]] = {
    "dashboard": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    "activities": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    "review.registrations": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
    },
    "review.bugs": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view"},
    },
    "review.resets": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
    },
    # 更改绑定邮箱人工申请审核（super_admin/admin view+manage；editor 不参与）
    "review.emails": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
    },
    # 学校身份人工验证审核（super_admin/admin view+manage；editor 不参与）
    "review.school": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
    },
    # V0.6.1 需求5：举报审核（仅具备审核权限的管理员；editor 不参与）
    "review.reports": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
    },
    "settings": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
    },
    "users": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    # ---------- CMS 扩展：内容类（admin/editor 均可 view+manage） ----------
    "announcements": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    "content": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    "members": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    "recruitment": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    "blog": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    "blog_tags": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    "projects": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    # 主题：内容类配置，admin 可管理；editor 不参与
    "themes": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
    },
    "media": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    # ---------- 评论：admin 可管理，editor 仅查看 ----------
    "comments": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view"},
    },
    # ---------- 安全/登录/实名：admin 仅 view，manage 留 super_admin ----------
    "security": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    "oauth": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    "sso": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    "realname": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    # ---------- 统计/日志：admin+editor 可查看 ----------
    "stats": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    "audit_logs": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    # ---------- Memo：admin/editor 可 manage（下架/恢复/全量浏览） ----------
    "memo": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view", "manage"},
    },
    # ---------- 用户徽章：admin 可管理（装饰性内容，非高危鉴权数据） ----------
    "badges": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
    },
    # ---------- 角色管理（V0.5.5 §3.2）：安全类模块，admin 仅 view，manage 仅 super_admin ----------
    "roles": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view"},
        Role.EDITOR: {"view"},
    },
    # ---------- V0.5.7 系统重置：唯一最高危权限，仅 super_admin（BG 由 require_permission 旁路） ----------
    "system_reset": {
        Role.SUPER_ADMIN: {"view", "manage"},
    },
    # ---------- V0.5.8 安全问题题库：内容类，admin view+manage；editor 仅查看 ----------
    "security_questions": {
        Role.SUPER_ADMIN: {"view", "manage"},
        Role.ADMIN: {"view", "manage"},
        Role.EDITOR: {"view"},
    },
}


def merge_group_permissions(groups: list[dict | None]) -> dict[str, list[str]]:
    """多用户组三态合并：任一 allow 优先 → 其次 readonly → 全部 deny 才 deny。

    三态在存储层保持为 actions 数组：["view","manage"]=allow、["view"]=readonly、
    []=deny。合并后仍输出同样格式，避免"只读"在运行时退化成"可管理"。
    """
    merged: dict[str, list[str]] = {}
    for module in PERMISSION_MODULES:
        best = 0
        for perms in groups:
            if not isinstance(perms, dict):
                continue
            actions = perms.get(module, [])
            if not isinstance(actions, list):
                continue
            if "manage" in actions:
                best = max(best, 2)
            elif "view" in actions:
                best = max(best, 1)
        merged[module] = ["view", "manage"] if best == 2 else (["view"] if best == 1 else [])
    return merged


def has_permission(
    role_value: str,
    overrides: dict | None,
    module: str,
    action: str,
    *,
    custom_perms: dict | None = None,
    builtin_perms: dict | None = None,
    group_perms: list[dict | None] | None = None,
) -> bool:
    """判定有效权限：super_admin 恒通过；override 命中模块则完全替代默认矩阵。

    V0.6.3 需求7 角色来源扩展（判定序）：
    1. super_admin → True（短路）；
    2. 用户级 overrides 命中模块 → 按列表；
    3. custom_perms 非 None（用户关联了自定义角色组）→ 完全替代，无回落；
    4. builtin_perms 命中模块（内置角色行在 DB 中的矩阵）→ 按 DB；
    5. 回落代码内置 ROLE_DEFAULTS。
    """
    if role_value == Role.SUPER_ADMIN.value:
        return True
    if overrides and module in overrides:
        actions = overrides[module]
        return isinstance(actions, list) and action in actions
    groups = list(group_perms or [])
    if custom_perms is not None:
        groups.append(custom_perms)
    if groups:
        return action in merge_group_permissions(groups).get(module, [])
    if builtin_perms and module in builtin_perms:
        actions = builtin_perms[module]
        return isinstance(actions, list) and action in actions
    role = Role(role_value)
    return action in ROLE_DEFAULTS.get(module, {}).get(role, set())


def resolve_role_permissions(
    role_value: str,
    custom_perms: dict | None = None,
    builtin_perms: dict | None = None,
    group_perms: list[dict | None] | None = None,
) -> dict[str, list[str]] | None:
    """有效角色矩阵快照（V0.6.3 需求7，/api/auth/me 返回给前端镜像判定用）。

    super_admin → None（has_permission 恒短路，前端同样视为全通过）；
    自定义角色 → 其 permissions；内置角色 → DB 行逐模块覆盖代码默认
    （DB 中动作被清空的模块表示拒绝，不残留代码默认）。
    """
    if role_value == Role.SUPER_ADMIN.value:
        return None
    groups = list(group_perms or [])
    if custom_perms is not None:
        groups.append(custom_perms)
    if groups:
        return merge_group_permissions(groups)
    merged: dict[str, list[str]] = {}
    for module, per_role in ROLE_DEFAULTS.items():
        actions = per_role.get(Role(role_value))
        if actions:
            merged[module] = sorted(actions)
    if builtin_perms:
        for module, actions in builtin_perms.items():
            if module not in PERMISSION_MODULES:
                continue
            if actions:
                merged[module] = sorted(set(actions))
            else:
                merged.pop(module, None)
    return merged


def require_permission(module: str, action: str):
    """模块级权限依赖：登录 + 会话校验同 require_role，再按矩阵判定有效权限。

    覆盖矩阵存于 users.permission_overrides（JSON，仅 super_admin 可写），
    每次请求实时读取，权限变更即时生效。角色来源（V0.6.3 需求7）：
    用户关联自定义角色组时取其 permissions；否则取内置角色行 DB 矩阵（缺失回落代码默认）。
    """
    async def _dep(request: Request, db: AsyncSession = Depends(get_db, scope="function")) -> dict:
        from app.db.models import CustomRole, UserCustomRole  # 延迟导入避免循环依赖

        ctx, user = await _authenticate(request, db)
        # Break-Glass：绕过 RBAC 权限校验（含 must_change_password / 实名门槛）
        if ctx.get("break_glass"):
            return ctx
        custom_perms: dict | None = None
        builtin_perms: dict | None = None
        group_perms: list[dict] = []
        if ctx["role"] != Role.SUPER_ADMIN.value:
            rows = (await db.execute(
                select(CustomRole.permissions)
                .join(UserCustomRole, UserCustomRole.role_id == CustomRole.id)
                .where(UserCustomRole.user_id == user.id, CustomRole.builtin_key.is_(None))
            )).scalars().all()
            group_perms = [p for p in rows if isinstance(p, dict)]
            if user.custom_role_id:
                row = await db.get(CustomRole, user.custom_role_id)
                if row is not None:
                    custom_perms = row.permissions or {}
            if not group_perms and custom_perms is None:
                row = (await db.execute(
                    select(CustomRole).where(CustomRole.builtin_key == ctx["role"])
                )).scalar_one_or_none()
                if row is not None:
                    builtin_perms = row.permissions or {}
        if not has_permission(
            ctx["role"], user.permission_overrides, module, action,
            custom_perms=custom_perms, builtin_perms=builtin_perms,
            group_perms=group_perms,
        ):
            raise HTTPException(status_code=403, detail="权限不足")
        if user.must_change_password:
            raise HTTPException(status_code=403, detail="请先修改初始密码",
                                headers={"X-Password-Change-Required": "1"})
        # 实名验证（Phase 6）：与 require_role 同一门槛（super_admin 豁免防死锁）
        role = Role(ctx["role"])
        if is_admin_tier(role) and role != Role.SUPER_ADMIN and not user.realname_verified:
            raise HTTPException(status_code=403, detail="请先完成实名验证",
                                headers={"X-Realname-Required": "1"})
        return ctx
    return _dep
