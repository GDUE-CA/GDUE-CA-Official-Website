/** 认证与权限的纯判定函数：无 React / 别名依赖，可直接用 node --test 覆盖。 */

export type PermissionMatrix = Record<string, string[]>;

/** 写请求方法集合（与 lib/api/client.ts 共用语义） */
export const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** 403 是否由 CSRF 令牌失效引起（新壳业务码或旧壳字符串码） */
export function isCsrfFailure(status: number, data: unknown, csrfCode = 1008): boolean {
  if (status !== 403 || !data || typeof data !== "object") return false;
  const code = (data as { code?: unknown }).code;
  return code === csrfCode || code === "csrf_failed";
}

/** 401 / 业务码 1002 视为登录态失效，需要清理本地会话快照 */
export function isSessionExpired(status: number, data?: unknown, unauthorizedCode = 1002): boolean {
  if (status === 401) return true;
  if (!data || typeof data !== "object") return false;
  return (data as { code?: unknown }).code === unauthorizedCode;
}

/** 前端界面级权限守卫；真实授权始终由后端 require_permission 决定 */
export function canAccess(
  matrix: PermissionMatrix | null | undefined,
  module: string,
  action: "view" | "manage",
  role?: string,
): boolean {
  if (role === "super_admin") return true;
  const actions = matrix?.[module];
  return Array.isArray(actions) && actions.includes(action);
}
