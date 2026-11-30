/**
 * 后台模块级权限。
 *
 * 默认矩阵由后端 `GET /api/admin/roles/meta` 下发（单一真值源）；
 * 下方 ROLE_DEFAULTS 仅为请求失败时的兼容快照，禁止新增模块时只改这里。
 * - super_admin 恒全通过
 * - override 键完全替代该模块的默认动作列表（可增可减）
 */
import { useEffect, useMemo, useState } from "react";
import { fetchMe } from "@/lib/api/auth";
import { fetchPermissionsMeta } from "@/lib/api/roles";
import type { AdminUser } from "@/types/api";

export const PERMISSION_MODULES = [
  "dashboard",
  "activities",
  "review.registrations",
  "review.bugs",
  "review.resets",
  "review.emails", // 更改绑定邮箱人工申请审核
  "review.school", // 学校身份人工验证审核（Module D）
  "review.reports", // V0.6.1 需求5：用户举报审核
  "settings",
  "users",
  "badges", // 用户徽章管理（用户详情页内）
  // ---------- CMS 扩展 ----------
  "announcements",
  "content",
  "members",
  "recruitment",
  "blog",
  "blog_tags",
  "projects",
  "themes",
  "comments",
  "media",
  "security",
  "oauth",
  "sso",
  "realname",
  "stats",
  "audit_logs",
  // ---------- Phase 8 Memo 碎片笔记 ----------
  "memo",
  // ---------- V0.5.5 §3.2 角色管理 ----------
  "roles",
  // ---------- V0.5.7 系统重置（仅 super_admin；Break-Glass 应急账号旁路） ----------
  "system_reset",
  // ---------- V0.5.8 安全问题预设题库 ----------
  "security_questions",
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];
export type PermissionAction = "view" | "manage" | "delete";

/** 存储层标记：显式禁止删除（与后端 DELETE_DENY 同值）。旧矩阵没有它时按 manage 推断可删。 */
export const DELETE_DENY = "!delete";

/**
 * 与后端 `module_allows` 同规则：delete 先看显式禁止/允许，旧数据回落 manage。
 * 新增动作时务必在后端同步，避免前后端判定漂移。
 */
export function actionsAllow(actions: string[] | undefined | null, action: PermissionAction): boolean {
  if (!actions) return false;
  if (action === "delete") {
    if (actions.includes(DELETE_DENY)) return false;
    if (actions.includes("delete")) return true;
    return actions.includes("manage");
  }
  return actions.includes(action);
}

/** 模块 → 动作列表 的覆盖（仅 super_admin 可写，后端强制校验取值） */
export type PermissionOverrides = Record<string, string[]>;

/** 各角色默认权限矩阵（与后端 ROLE_DEFAULTS 一致） */
export const ROLE_DEFAULTS: Record<string, Partial<Record<PermissionModule, PermissionAction[]>>> = {
  super_admin: {
    dashboard: ["view", "manage"],
    activities: ["view", "manage"],
    "review.registrations": ["view", "manage"],
    "review.bugs": ["view", "manage"],
    "review.resets": ["view", "manage"],
    "review.emails": ["view", "manage"],
    "review.school": ["view", "manage"],
    "review.reports": ["view", "manage"],
    settings: ["view", "manage"],
    users: ["view", "manage"],
    badges: ["view", "manage"],
    announcements: ["view", "manage"],
    content: ["view", "manage"],
    members: ["view", "manage"],
    recruitment: ["view", "manage"],
    blog: ["view", "manage"],
    blog_tags: ["view", "manage"],
    projects: ["view", "manage"],
    themes: ["view", "manage"],
    comments: ["view", "manage"],
    media: ["view", "manage"],
    security: ["view", "manage"],
    oauth: ["view", "manage"],
    sso: ["view", "manage"],
    realname: ["view", "manage"],
    stats: ["view", "manage"],
    audit_logs: ["view", "manage"],
    roles: ["view", "manage"],
    // V0.5.7 最高危权限：仅 super_admin
    system_reset: ["view", "manage"],
  },
  admin: {
    dashboard: ["view"],
    activities: ["view", "manage"],
    "review.registrations": ["view", "manage"],
    "review.bugs": ["view", "manage"],
    "review.resets": ["view", "manage"],
    "review.emails": ["view", "manage"],
    "review.school": ["view", "manage"],
    "review.reports": ["view", "manage"],
    settings: ["view", "manage"],
    users: ["view"],
    badges: ["view", "manage"],
    // 内容类：admin 可管理
    announcements: ["view", "manage"],
    content: ["view", "manage"],
    members: ["view", "manage"],
    recruitment: ["view", "manage"],
    blog: ["view", "manage"],
    blog_tags: ["view", "manage"],
    projects: ["view", "manage"],
    themes: ["view", "manage"],
    comments: ["view", "manage"],
    media: ["view", "manage"],
    // 安全/登录/实名：admin 仅查看，manage 留 super_admin
    security: ["view"],
    oauth: ["view"],
    sso: ["view"],
    realname: ["view"],
    stats: ["view"],
    audit_logs: ["view"],
    // 角色管理：安全类模块，admin 仅查看，manage 留 super_admin
    roles: ["view"],
  },
  editor: {
    dashboard: ["view"],
    activities: ["view", "manage"],
    "review.bugs": ["view"],
    users: ["view"],
    // 内容类：editor 可管理
    announcements: ["view", "manage"],
    content: ["view", "manage"],
    members: ["view", "manage"],
    recruitment: ["view", "manage"],
    blog: ["view", "manage"],
    blog_tags: ["view", "manage"],
    projects: ["view", "manage"],
    media: ["view", "manage"],
    // 其余仅查看
    comments: ["view"],
    security: ["view"],
    oauth: ["view"],
    sso: ["view"],
    realname: ["view"],
    stats: ["view"],
    audit_logs: ["view"],
    roles: ["view"],
  },
  member: {},
};

/** 判定某角色（含 override）对模块动作是否有权限 */
export function hasPermission(
  role: string,
  overrides: PermissionOverrides | null | undefined,
  module: PermissionModule,
  action: PermissionAction,
  defaults?: Record<string, Record<string, string[]>> | null,
  rolePermissions?: Record<string, string[]> | null
): boolean {
  if (role === "super_admin") return true;
  const override = overrides?.[module];
  if (override) return actionsAllow(override, action);
  // 服务端解析结果（多用户组合并后）优先，模块缺失即拒绝
  if (rolePermissions) return actionsAllow(rolePermissions[module], action);
  const actions = (defaults?.[role]?.[module] ?? ROLE_DEFAULTS[role]?.[module]) as PermissionAction[] | undefined;
  return actionsAllow(actions, action);
}

/** 当前登录者的有效权限上下文（fetchMe 实时计算，不读 localStorage 旧 role）
 *
 * 判定序（与后端 has_permission 一致）：
 * super_admin → 恒通过；账号级 override 命中模块 → 按列表（完全替代）；
 * 服务端解析的 role_permissions（自定义角色组权限 或 内置角色 DB 合并默认）→ 按列表；
 * role_permissions 缺失（旧会话）→ 回落代码镜像 ROLE_DEFAULTS。
 */
export function useEffectivePermissions() {
  const [ctx, setCtx] = useState<{
    role: string;
    overrides: PermissionOverrides | null;
    rolePermissions: Record<string, string[]> | null;
    defaults: Record<string, Record<string, string[]>>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetchMe(),
      fetchPermissionsMeta().catch(() => null),
    ])
      .then(([me, meta]) => {
        if (cancelled) return;
        setCtx({
          role: me.role,
          overrides: me.permission_overrides ?? null,
          rolePermissions: me.role_permissions ?? null,
          defaults: meta?.role_defaults ?? {},
        });
      })
      .catch(() => {
        // 未登录等场景由布局守卫处理
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return useMemo(
    () => ({
      ready: ctx !== null,
      role: ctx?.role ?? null,
      defaults: ctx?.defaults ?? {},
      can(module: PermissionModule, action: PermissionAction) {
        if (!ctx) return false;
        if (ctx.role === "super_admin") return true;
        const override = ctx.overrides?.[module];
        if (override) return actionsAllow(override, action);
        // role_permissions 为服务端完整解析结果：模块键缺失 = 拒绝（不可回落内置默认）
        if (ctx.rolePermissions) {
          return actionsAllow(ctx.rolePermissions[module], action);
        }
        const actions = ctx.defaults[ctx.role]?.[module] ?? ROLE_DEFAULTS[ctx.role]?.[module];
        return actionsAllow(actions, action);
      },
    }),
    [ctx]
  );
}
