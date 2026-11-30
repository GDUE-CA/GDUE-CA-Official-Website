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
    DELETE = "delete"


ALL_ACTIONS = ("view", "manage", "delete")

# 存储层专用标记：显式「禁止删除」。
# 旧矩阵只有 view/manage，没有删除概念，按下述兼容规则推得 delete = manage；
# 只有管理员在矩阵里显式关掉删除时才会写这个标记，避免「manage 但不可删」被旧规则重新解释成可删。
DELETE_DENY = "!delete"
STORED_ACTIONS = (*ALL_ACTIONS, DELETE_DENY)


def _actions_of(value: object) -> list[str]:
    """把存储值收成动作列表（非 list / 脏数据一律按空处理）。"""
    if not isinstance(value, list):
        return []
    return [a for a in value if isinstance(a, str)]


def module_allows(value: object, action: str) -> bool:
    """按旧矩阵兼容规则判定单个模块是否允许某动作。

    delete 的判定顺序：显式禁止 > 显式允许 > 旧规则（manage 隐含可删）。
    其余动作用简单成员判定。
    """
    actions = _actions_of(value)
    if action == PermAction.DELETE.value:
        if DELETE_DENY in actions:
            return False
        if PermAction.DELETE.value in actions:
            return True
        return PermAction.MANAGE.value in actions
    return action in actions


def expand_actions(value: object) -> list[str]:
    """把（可能是旧格式的）模块动作展开成显式列表，供快照下发给前端。

    旧数据 ["view","manage"] → ["view","manage","delete"]；
    显式关删除 → ["view","manage","!delete"]；
    只读（无 manage）不额外标 !delete，删除本就不可用，避免快照噪音；
    拒绝（空列表）仍返回 []，语义不变。
    """
    actions = _actions_of(value)
    if not actions:
        return []
    out: list[str] = []
    if PermAction.VIEW.value in actions:
        out.append(PermAction.VIEW.value)
    if PermAction.MANAGE.value in actions:
        out.append(PermAction.MANAGE.value)
    # 删除维度只在「与 manage 相关」或「显式声明」时才写出来
    if DELETE_DENY in actions:
        if PermAction.MANAGE.value in actions:
            out.append(DELETE_DENY)
    elif PermAction.DELETE.value in actions:
        out.append(PermAction.DELETE.value)
    elif PermAction.MANAGE.value in actions:
        out.append(PermAction.DELETE.value)
    return out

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
    []=deny。delete 是第四维：任一组合显式允许即可删（与 allow 优先原则一致），
    合并结果在涉及修改能力时给出显式 delete / !delete，避免下游再按旧规则推一遍。
    """
    merged: dict[str, list[str]] = {}
    for module in PERMISSION_MODULES:
        view = False
        manage = False
        delete = False
        for perms in groups:
            if not isinstance(perms, dict):
                continue
            actions = _actions_of(perms.get(module))
            if PermAction.VIEW.value in actions:
                view = True
            if PermAction.MANAGE.value in actions:
                manage = True
            if module_allows(actions, PermAction.DELETE.value):
                delete = True
        out: list[str] = []
        if view:
            out.append(PermAction.VIEW.value)
        if manage:
            out.append(PermAction.MANAGE.value)
        if delete:
            out.append(PermAction.DELETE.value)
        elif manage:
            # 有修改但没有删除 → 显式标记，防止下游按旧规则重新解释成可删
            out.append(DELETE_DENY)
        merged[module] = out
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
        return module_allows(overrides[module], action)
    groups = list(group_perms or [])
    if custom_perms is not None:
        groups.append(custom_perms)
    if groups:
        return module_allows(merge_group_permissions(groups).get(module, []), action)
    if builtin_perms and module in builtin_perms:
        return module_allows(builtin_perms[module], action)
    role = Role(role_value)
    return module_allows(sorted(ROLE_DEFAULTS.get(module, {}).get(role, set())), action)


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
            merged[module] = sorted(expand_actions(sorted(actions)))
    if builtin_perms:
        for module, actions in builtin_perms.items():
            if module not in PERMISSION_MODULES:
                continue
            expanded = expand_actions(actions)
            if expanded:
                merged[module] = sorted(expanded)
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
