/**
 * 桌宠的页面准入。
 *
 * 网站就是桌宠的桌面，但不是所有页面都该让桌宠跟进去：
 * 管理后台、登录/实名等需要人自己完成的流程要拦住；
 * 用户设置是用户自己的桌面，可以进。
 */

const BLOCKED_PREFIXES = ["/admin", "/auth", "/realname", "/api"] as const;

/** 去掉语言前缀，判断真正的页面段。 */
export function petPagePath(pathname: string | null | undefined): string {
  if (!pathname) return "/";
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const parts = path.split("/").filter(Boolean);
  if (parts.length > 1 && /^[a-z]{2}(-[a-z]{2})?$/i.test(parts[0])) return `/${parts.slice(1).join("/")}`;
  return path;
}

export function isAdminPath(pathname: string | null | undefined): boolean {
  const path = petPagePath(pathname);
  return path === "/admin" || path.startsWith("/admin/");
}

/** 桌宠可以出现在这个页面，也才可以被引导打开这个页面。 */
export function petAllowedOnPath(pathname: string | null | undefined): boolean {
  const path = petPagePath(pathname);
  return !BLOCKED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** 设置面板允许跳转的用户设置页；/admin 永远不在此列。 */
export function petUserSettingsPath(locale: string): string {
  return `/${locale}/setting/display`;
}
