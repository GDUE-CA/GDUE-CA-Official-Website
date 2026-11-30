"use client";

/**
 * NavMobile - 移动端右侧抽屉导航
 * - 由 NavDesktop 持有 open 状态并通过 props 传入
 * - 顶部身份卡片（整块可点）两套状态：
 *   · 访客：灰色匿名头像 + 「访客」+ 提示「登录解锁全部个人功能」→ 点击跳登录页
 *   · 已登录：圆形头像 + 昵称 + @username + 身份徽章 + 个性签名 → 点击跳个人主页 /u/{username}
 * - 主导航：首页 / 活动 / 社区（折叠父项，默认收起）/ 关于我们
 * - 「快捷设置」折叠下拉（默认收起）：仅明暗主题切换 + 语言下拉
 *   语言使用原生 <select>，由系统渲染选择器：iOS 轮盘、Android 菜单、Windows 下拉
 * - 底部：仅登录用户显示「前往设置」→ /setting；访客隐藏
 * - 抽屉内不放独立登录按钮
 *
 * 配套组件：NavDesktop.tsx（桌面端 header，持有 open 状态）
 */
import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import X from "@/assets/icons/action/x.svg";
import Sun from "@/assets/icons/status/sun.svg";
import Moon from "@/assets/icons/status/moon.svg";
import ChevronDown from "@/assets/icons/navigation/chevron-down.svg";
import UserCircle from "@/assets/icons/user/user-circle.svg";
import SettingsIcon from "@/assets/icons/navigation/settings.svg";
import { locales, localeDisplayName, type Locale } from "@/lib/i18n";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/shared/BrandMark";
import { cn } from "@/lib/utils";
import { navTransitionTypes } from "@/lib/navTransition";
import { isLogged } from "@/lib/auth";
import { fetchMe } from "@/lib/api/auth";
import { API_BASE_URL, ApiError } from "@/lib/api/client";
import { applyThemeMode, getResolvedTheme } from "@/lib/theme";
import type { AdminUser } from "@/types/api";

/** 一级导航项（「社区」为折叠父菜单，单独渲染） */
const navItems = [
  { key: "nav.home", href: "" },
  { key: "nav.announcements", href: "/announcements" },
  { key: "nav.events", href: "/events" },
] as const;

/** 「社区」折叠父菜单的子项 */
const communityItems = [
  { key: "nav.memo", href: "/memo" },
  { key: "nav.blog", href: "/blog" },
  { key: "nav.projects", href: "/projects" },
  { key: "nav.friends", href: "/friends" },
] as const;

/** 末尾一级导航项 */
const tailItems = [
  { key: "nav.about", href: "/about" },
  { key: "nav.submit", href: "/submit" },
] as const;

/** 拼接头像完整 URL（与 UserMenu 规则一致） */
function avatarFullUrl(url: string | null | undefined): string {
  if (!url) return "";
  if (url.startsWith("http")) return url;
  const base = API_BASE_URL.replace(/\/+$/, "");
  return url.startsWith("/") ? `${base}${url}` : `${base}/${url}`;
}

export function NavMobile({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();

  /** 当前颜色模式（打开抽屉时从 <html> 同步） */
  const [theme, setTheme] = useState<"light" | "dark">("light");
  /** 「快捷设置」折叠面板开关（默认收起） */
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 「社区」折叠父菜单开关（默认收起） */
  const [communityOpen, setCommunityOpen] = useState(false);

  /** 登录态与用户资料 */
  const [loggedIn, setLoggedIn] = useState(false);
  const [profile, setProfile] = useState<AdminUser | null>(null);
  const [imgError, setImgError] = useState(false);

  /** 构建带语言前缀的路径 */
  function localePath(href: string) {
    return `/${locale}${href}`;
  }

  /** 判断当前路由是否激活 */
  function isActive(href: string) {
    const fullHref = localePath(href);
    if (href === "") {
      return pathname === `/${locale}`;
    }
    return pathname.startsWith(fullHref);
  }

  /** 任一子页面激活 → 父项「社区」高亮 */
  const communityActive = communityItems.some((item) => isActive(item.href));

  /** 拉取登录态与用户资料（抽屉首次挂载时） */
  useEffect(() => {
    const logged = isLogged();
    setLoggedIn(logged);
    if (logged) {
      fetchMe()
        .then((p) => setProfile(p))
        .catch((err) => {
          if (err instanceof ApiError && err.status === 401) {
            setLoggedIn(false);
            setProfile(null);
          }
        });
    }
  }, []);

  /** 抽屉打开时锁滚动 + 同步主题 + 重置折叠面板 */
  useEffect(() => {
    if (!open) return;

    setTheme(getResolvedTheme());
    setSettingsOpen(false);
    setCommunityOpen(false);

    // iOS Safari 只设 overflow:hidden 仍会滚动 body；固定 body 并保留原 scrollY，
    // 关闭时再恢复到同一位置，避免抽屉打开后背景页面乱跑。
    const body = document.body;
    const html = document.documentElement;
    const scrollY = window.scrollY;
    const scrollbarWidth = window.innerWidth - html.clientWidth;
    const previous = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
      paddingRight: body.style.paddingRight,
      overscrollBehavior: html.style.overscrollBehavior,
    };

    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;
    html.style.overscrollBehavior = "none";

    return () => {
      body.style.position = previous.position;
      body.style.top = previous.top;
      body.style.left = previous.left;
      body.style.right = previous.right;
      body.style.width = previous.width;
      body.style.overflow = previous.overflow;
      body.style.paddingRight = previous.paddingRight;
      html.style.overscrollBehavior = previous.overscrollBehavior;
      window.scrollTo(0, scrollY);
    };
  }, [open]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent("gdueca:pet-event", {
      detail: { type: open ? "nav-open" : "nav-close" },
    }));
  }, [open]);

  /** Escape 键关闭菜单 */
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  /** 抽屉内链接点击：关闭抽屉 */
  function handleDrawerNavigate() {
    onClose();
  }

  /** 设置主题（写入 localStorage 并同步 <html>.dark） */
  function applyMode(mode: "light" | "dark") {
    applyThemeMode(mode);
    setTheme(mode);
  }

  /** 语言切换：替换路径中的语言前缀 */
  function switchLocale(target: Locale) {
    if (target === locale) return;
    handleDrawerNavigate();
    const segments = pathname.split("/");
    segments[1] = target;
    router.push(segments.join("/"));
  }

  const avatarUrl = !imgError ? avatarFullUrl(profile?.avatar_url) : "";
  const displayName = profile?.display_name || profile?.username || "";
  const hasIdentityBadge = Boolean(
    profile?.identity_school_verified || profile?.club_position
  );

  return (
    <>
      <div
        className={cn(
          "md:hidden fixed inset-0 z-[60] bg-black/50 transition-opacity duration-200",
          open ? "opacity-100" : "pointer-events-none opacity-0"
        )}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={cn(
          "glass-panel glass-panel-strong md:hidden fixed inset-y-3 right-3 z-[61] w-[20rem] max-w-[calc(100vw-1.5rem)] flex flex-col overflow-hidden rounded-[26px] transition-[translate,box-shadow] duration-300",
          open
            ? "translate-x-0"
            : "pointer-events-none shadow-none translate-x-[calc(100%+3rem)]"
        )}
        style={{
          position: "fixed",
          top: "calc(12px + env(safe-area-inset-top, 0px))",
          right: "calc(12px + env(safe-area-inset-right, 0px))",
          bottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
          left: "auto",
          transitionTimingFunction: "cubic-bezier(0.32, 0.72, 0, 1)",
          willChange: "translate",
          boxShadow: open ? "var(--glass-shadow)" : "none",
        }}
        role="dialog"
        aria-modal={open}
        aria-hidden={!open}
        aria-label={t("nav.menu")}
        data-open={open ? "true" : "false"}
        inert={!open}
      >
            {/* 头部 */}
            <div className="flex h-16 shrink-0 items-center justify-between px-4">
              <BrandMark />
              <Button
                variant="ghost"
                size="icon"
                className="h-10 w-10 rounded-full border border-border/60 bg-card/50"
                onClick={onClose}
                aria-label={t("common.close")}
              >
                <X className="h-5 w-5" />
              </Button>
            </div>

            {/* 主体（可滚动）：身份卡片 + 主导航 + 快捷设置 */}
            <nav className="flex flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain touch-pan-y p-3 pt-1">
              {/* ===== 顶部身份卡片（整块可点） ===== */}
              {loggedIn ? (
                <Link
                  href={localePath(`/u/${profile?.username ?? ""}`)}
                  onClick={handleDrawerNavigate}
                  className={cn(
                    "glass-soft flex min-h-[60px] items-center gap-3 rounded-2xl p-3 transition-colors hover:bg-card/80",
                    !profile && "pointer-events-none opacity-70"
                  )}
                  aria-label={t("nav.personalSettings")}
                >
                  <span className="shrink-0">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={displayName}
                        className="h-12 w-12 rounded-full object-cover bg-secondary"
                        onError={() => setImgError(true)}
                      />
                    ) : (
                      <UserCircle className="h-12 w-12 text-muted-foreground" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold text-foreground">
                      {displayName || t("nav.accountMenu")}
                    </span>
                    {profile?.username && (
                      <span className="block truncate text-xs text-muted-foreground">
                        @{profile.username}
                      </span>
                    )}
                    {hasIdentityBadge && (
                      <span className="mt-1 inline-flex items-center rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
                        {profile?.identity_school_verified
                          ? t("profile.tagSchool")
                          : t("profile.tagClub")}
                      </span>
                    )}
                    {profile?.bio && (
                      <span className="mt-1 block truncate text-xs text-muted-foreground">
                        {profile.bio}
                      </span>
                    )}
                  </span>
                </Link>
              ) : (
                <Link
                  href={localePath("/login")}
                  onClick={handleDrawerNavigate}
                  className="glass-soft flex min-h-[60px] items-center gap-3 rounded-2xl p-3 transition-colors hover:bg-card/80"
                >
                  <UserCircle className="h-12 w-12 text-muted-foreground/60 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold text-foreground">
                      {t("nav.guest")}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t("nav.guestHint")}
                    </span>
                  </span>
                </Link>
              )}

              {/* ===== 主导航列表 ===== */}
              {navItems.map((item) => (
                <Link
                  key={item.key}
                  href={localePath(item.href)}
                  transitionTypes={navTransitionTypes(pathname, locale, item.href)}
                  onClick={handleDrawerNavigate}
                  className={cn(
                    "px-4 py-3 min-h-11 rounded-2xl text-sm font-medium transition-colors",
                    isActive(item.href)
                      ? "bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white shadow-[0_8px_20px_-12px_hsl(199_94%_48%_/_0.65)]"
                      : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                  )}
                >
                  {t(item.key)}
                </Link>
              ))}

              {/* 「社区」折叠父项 */}
              <div className="flex flex-col">
                <button
                  type="button"
                  onClick={() => setCommunityOpen((v) => !v)}
                  aria-expanded={communityOpen}
                  className={cn(
                    "flex items-center justify-between px-4 py-3 min-h-11 rounded-2xl text-sm font-medium transition-colors",
                    communityActive
                      ? "bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white shadow-[0_8px_20px_-12px_hsl(199_94%_48%_/_0.65)]"
                      : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                  )}
                >
                  <span>{t("nav.community")}</span>
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 transition-transform",
                      communityOpen && "rotate-180"
                    )}
                  />
                </button>
                <div
                  aria-hidden={!communityOpen}
                  className={cn(
                    "grid transition-[grid-template-rows] motion-reduce:transition-none",
                    communityOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                  )}
                >
                  <div className="overflow-hidden min-h-0">
                    <div className="ml-2 border-l-2 border-border/60 pl-3 flex flex-col gap-1 py-1">
                      {communityItems.map((item) => (
                        <Link
                          key={item.key}
                          href={localePath(item.href)}
                          transitionTypes={navTransitionTypes(pathname, locale, item.href)}
                          tabIndex={communityOpen ? undefined : -1}
                          onClick={handleDrawerNavigate}
                          className={cn(
                            "px-3 py-2.5 min-h-11 flex items-center rounded-md text-sm transition-colors",
                            isActive(item.href)
                              ? "bg-sky-500/12 text-primary font-medium"
                              : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                          )}
                        >
                          {t(item.key)}
                        </Link>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {tailItems.map((item) => (
                <Link
                  key={item.key}
                  href={localePath(item.href)}
                  transitionTypes={navTransitionTypes(pathname, locale, item.href)}
                  onClick={handleDrawerNavigate}
                  className={cn(
                    "px-4 py-3 min-h-11 rounded-2xl text-sm font-medium transition-colors",
                    isActive(item.href)
                      ? "bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white shadow-[0_8px_20px_-12px_hsl(199_94%_48%_/_0.65)]"
                      : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                  )}
                >
                  {t(item.key)}
                </Link>
              ))}

              {/* ===== 分隔线 + 快捷设置折叠下拉 ===== */}
              <div className="border-t border-border my-1" />
              <div className="flex flex-col">
                <button
                  type="button"
                  onClick={() => setSettingsOpen((v) => !v)}
                  aria-expanded={settingsOpen}
                  className={cn(
                    "flex items-center justify-between px-4 py-3 min-h-11 rounded-2xl text-sm font-medium transition-colors",
                    settingsOpen
                      ? "bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white shadow-[0_8px_20px_-12px_hsl(199_94%_48%_/_0.65)]"
                      : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                  )}
                >
                  <span>{t("nav.quickSettings")}</span>
                  <ChevronDown
                    className={cn(
                      "h-4 w-4 transition-transform",
                      settingsOpen && "rotate-180"
                    )}
                  />
                </button>

                <div
                  aria-hidden={!settingsOpen}
                  className={cn(
                    "grid transition-[grid-template-rows] motion-reduce:transition-none",
                    settingsOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                  )}
                >
                  <div className="overflow-hidden min-h-0">
                    <div className="ml-2 border-l-2 border-border/60 pl-3 space-y-3 py-2">
                      <div>
                        <p className="text-xs text-muted-foreground mb-2">
                          {t("nav.theme")}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            tabIndex={settingsOpen ? undefined : -1}
                            onClick={() => applyMode("light")}
                            className={cn(
                              "flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 min-h-11 text-xs font-medium backdrop-blur-md transition-colors",
                              theme === "light"
                                ? "border-transparent bg-foreground text-background"
                                : "border-border/60 bg-card/40 text-muted-foreground hover:bg-card"
                            )}
                          >
                            <Sun className="h-3.5 w-3.5" />
                            {t("common.themeLight")}
                          </button>
                          <button
                            type="button"
                            tabIndex={settingsOpen ? undefined : -1}
                            onClick={() => applyMode("dark")}
                            className={cn(
                              "flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 min-h-11 text-xs font-medium backdrop-blur-md transition-colors",
                              theme === "dark"
                                ? "border-transparent bg-foreground text-background"
                                : "border-border/60 bg-card/40 text-muted-foreground hover:bg-card"
                            )}
                          >
                            <Moon className="h-3.5 w-3.5" />
                            {t("common.themeDark")}
                          </button>
                        </div>
                      </div>

                      <div>
                        <p className="text-xs text-muted-foreground mb-2">
                          {t("nav.language")}
                        </p>
                        <div className="relative">
                          <select
                            value={locale}
                            tabIndex={settingsOpen ? undefined : -1}
                            aria-label={t("nav.language")}
                            style={{ colorScheme: theme }}
                            onChange={(e) => switchLocale(e.target.value as Locale)}
                            className="min-h-11 w-full appearance-none rounded-xl border border-border/60 bg-card/40 py-2.5 pl-3 pr-9 text-sm font-medium text-foreground backdrop-blur-md transition-colors hover:bg-card focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {locales.map((loc) => (
                              <option key={loc} value={loc}>
                                {localeDisplayName(loc)}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            aria-hidden="true"
                            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </nav>

            {/* ===== 底部：仅登录用户显示「前往设置」 ===== */}
            {loggedIn && (
              <div className="border-t border-border/50 p-4 shrink-0">
                <Link
                  href={localePath("/setting")}
                  onClick={handleDrawerNavigate}
                  className="flex items-center gap-3 px-4 py-3 min-h-11 rounded-md text-sm font-medium text-muted-foreground transition-colors hover:text-foreground hover:bg-muted"
                >
                  <SettingsIcon className="h-4 w-4" />
                  {t("nav.goToSettings")}
                </Link>
              </div>
            )}
      </aside>
    </>
  );
}
