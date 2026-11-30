"use client";

/**
 * SettingShell —— 个人设置整体框架（对齐 /admin 后台的交互与视觉）
 *
 * 与 /admin 一致的部分：
 * - 顶部 56px 通栏：左汉堡（桌面折叠侧栏 / 移动打开抽屉），右主题切换 + 返回官网
 * - 桌面单一可折叠侧边栏（w-64 ↔ w-16，状态存 localStorage）：一级分组点击垂直展开，
 *   折叠模式仅图标 + 悬浮 popover 展示子项；绝不新开第二列
 * - 右侧顶部面包屑（个人设置 / 一级 / 二级），主内容独立滚动
 * - 主内容 admin-surface + glass-panel，与后台同底色、同玻璃强度、同间距
 * - 移动端左侧抽屉（同款 spring 动画），内容区直出
 *
 * 一级分组按「人怎么找东西」分层（7 组，与后台信息架构同构）：
 *   个人资料 → 账号与安全 → 隐私与通知 → 偏好设置 → 数据与授权 → 关于本站 → 系统管理(管理员)
 * 路由地址不变，深链与权限逻辑不受影响。
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import User from "@/assets/icons/user/user.svg";
import ShieldCheck from "@/assets/icons/status/shield-check.svg";
import Lock from "@/assets/icons/status/lock.svg";
import Bell from "@/assets/icons/status/bell.svg";
import Palette from "@/assets/icons/status/palette.svg";
import HardDrive from "@/assets/icons/status/hard-drive.svg";
import KeyRound from "@/assets/icons/status/key-round.svg";
import Database from "@/assets/icons/status/database.svg";
import Info from "@/assets/icons/status/info.svg";
import Settings from "@/assets/icons/navigation/settings.svg";
import LockKeyhole from "@/assets/icons/status/lock-keyhole.svg";
import Smartphone from "@/assets/icons/status/smartphone.svg";
import Mail from "@/assets/icons/status/mail.svg";
import MonitorSmartphone from "@/assets/icons/status/monitor-smartphone.svg";
import HeartPulse from "@/assets/icons/status/heart-pulse.svg";
import SlidersHorizontal from "@/assets/icons/action/sliders-horizontal.svg";
import Ban from "@/assets/icons/status/ban.svg";
import Download from "@/assets/icons/action/download.svg";
import UserX from "@/assets/icons/user/user-x.svg";
import LayoutDashboard from "@/assets/icons/navigation/layout-dashboard.svg";
import Users from "@/assets/icons/user/users.svg";
import UserCog from "@/assets/icons/user/user-cog.svg";
import FileText from "@/assets/icons/status/file-text.svg";
import ScrollText from "@/assets/icons/status/scroll-text.svg";
import Megaphone from "@/assets/icons/status/megaphone.svg";
import ChevronRight from "@/assets/icons/navigation/chevron-right.svg";
import MenuIcon from "@/assets/icons/navigation/menu.svg";
import XIcon from "@/assets/icons/action/x.svg";
import ExternalLink from "@/assets/icons/navigation/external-link.svg";
import type { IconComponent } from "@/types/icons";
import { useI18n } from "@/i18n/provider";
import { useLocalizedPath } from "@/lib/navigation";
import { useDirtyGuard } from "@/components/setting/SettingGuardContext";
import { BrandMark } from "@/components/shared/BrandMark";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { getSession, isAdminRole } from "@/lib/auth";
import { APP_VERSION } from "@/lib/version";
import { cn } from "@/lib/utils";

/** 折叠状态 localStorage 键（与后台区分，互不影响） */
const SIDEBAR_KEY = "gdueca-setting-sidebar";

interface SubItem {
  key: string;
  href: string;
  icon: IconComponent;
  /** 外链（跳出 /setting，前往 /admin 后台） */
  external?: boolean;
  /** 功能尚未上线（P1/P2），置灰展示 */
  disabled?: boolean;
}
interface Group {
  key: string;
  icon: IconComponent;
  items: SubItem[];
  /** 管理员专属分组 */
  adminOnly?: boolean;
}

const GROUPS: Group[] = [
  {
    key: "setting.group.profile",
    icon: User,
    items: [{ key: "setting.tabs.profile", href: "/setting/profile", icon: User }],
  },
  {
    key: "setting.group.security",
    icon: ShieldCheck,
    items: [
      { key: "setting.tabs.password", href: "/setting/security", icon: LockKeyhole },
      { key: "setting.tabs.phone", href: "/setting/security/phone", icon: Smartphone },
      { key: "setting.tabs.email", href: "/setting/security/email", icon: Mail },
      { key: "setting.tabs.sessions", href: "/setting/sessions", icon: MonitorSmartphone },
      { key: "setting.tabs.totp", href: "/setting/security/totp", icon: ShieldCheck, disabled: true },
      { key: "setting.tabs.emergencyContact", href: "/setting/security/emergency-contact", icon: HeartPulse, disabled: true },
    ],
  },
  {
    key: "setting.group.privacyHub",
    icon: Lock,
    items: [
      { key: "setting.tabs.privacy", href: "/setting/privacy", icon: SlidersHorizontal },
      { key: "setting.tabs.blocks", href: "/setting/privacy/blocks", icon: Ban },
      { key: "setting.tabs.notifications", href: "/setting/notifications", icon: Bell },
    ],
  },
  {
    key: "setting.group.preferences",
    icon: Palette,
    items: [
      { key: "setting.tabs.display", href: "/setting/display", icon: Palette },
      { key: "setting.tabs.storage", href: "/setting/storage", icon: HardDrive },
    ],
  },
  {
    key: "setting.group.dataAuth",
    icon: Database,
    items: [
      { key: "setting.tabs.connections", href: "/setting/connections", icon: KeyRound },
      { key: "setting.tabs.dataExport", href: "/setting/data/export", icon: Download, disabled: true },
      { key: "setting.tabs.dataDelete", href: "/setting/data/delete", icon: UserX, disabled: true },
    ],
  },
  {
    key: "setting.group.about",
    icon: Info,
    items: [{ key: "setting.tabs.about", href: "/setting/about", icon: Info }],
  },
  // —— 管理员专属：系统管理（子项全部外链到独立后台 /admin） ——
  {
    key: "setting.group.system",
    icon: Settings,
    adminOnly: true,
    items: [
      { key: "setting.system.dashboard", href: "/admin/dashboard", icon: LayoutDashboard, external: true },
      { key: "setting.system.users", href: "/admin/users", icon: Users, external: true },
      { key: "setting.system.roles", href: "/admin/security/access-control", icon: UserCog, external: true },
      { key: "setting.system.content", href: "/admin/memo", icon: FileText, external: true },
      { key: "setting.system.config", href: "/admin/settings", icon: Settings, external: true },
      { key: "setting.system.audit", href: "/admin/audit-logs", icon: ScrollText, external: true },
      { key: "setting.system.announcements", href: "/admin/announcements", icon: Megaphone, external: true },
      { key: "setting.system.themes", href: "/admin/themes", icon: Palette, external: true },
    ],
  },
];

export function SettingShell({ children }: { children: React.ReactNode }) {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const { guardNavigate } = useDirtyGuard();
  const lp = useLocalizedPath();

  const session = getSession();
  const adminVisible = isAdminRole(session?.role);

  // 本地化所有 href；按角色过滤管理员分组
  const groups = GROUPS.filter((g) => !g.adminOnly || adminVisible).map((g) => ({
    ...g,
    items: g.items.map((it) => ({ ...it, href: lp(it.href) })),
  }));
  const homeHref = `/${locale}`;

  /** 子项激活判断（基于 pathname 前缀） */
  function isActive(href: string) {
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  /** 当前命中项：取最长 href，避免 /setting/privacy 吃掉 /setting/privacy/blocks */
  function findActiveItem(): { group: (typeof groups)[number]; item: SubItem } | null {
    let best: { group: (typeof groups)[number]; item: SubItem } | null = null;
    for (const g of groups) {
      for (const it of g.items) {
        if (isActive(it.href) && (!best || it.href.length > best.item.href.length)) {
          best = { group: g, item: it };
        }
      }
    }
    return best;
  }

  const active = findActiveItem();

  // 桌面端当前展开的一级分组 key（null=全部收起，手风琴式单开）；pathname 变化时跟随当前页
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(active?.group.key ?? null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // 桌面侧栏折叠状态：false=展开 w-64，true=折叠 w-16；mount 时从 localStorage 读取
  const [collapsed, setCollapsed] = useState(false);
  // 折叠模式下的悬浮分组（popover）
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  // popover 用 fixed 定位贴住图标右缘：避免被侧栏/滚动容器裁切
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number } | null>(null);

  /** 打开折叠态分组弹层：以分组图标为锚点计算 fixed 坐标 */
  function openCollapsedPopover(key: string, el: HTMLElement, itemCount: number) {
    const rect = el.getBoundingClientRect();
    const estimatedHeight = itemCount * 40 + 48;
    setPopoverPos({
      // 底部空间不足时向上收，避免弹层超出视口
      top: Math.max(8, Math.min(rect.top, window.innerHeight - estimatedHeight - 16)),
      // 左缘与图标栏重叠 1px，鼠标从图标移入弹层时不会触发 mouseleave
      left: Math.max(8, Math.min(rect.right - 1, window.innerWidth - 232)),
    });
    setHoveredKey(key);
  }

  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_KEY) === "collapsed") setCollapsed(true);
    } catch {
      /* localStorage 不可用时保持展开 */
    }
  }, []);

  useEffect(() => {
    setHoveredKey(null);
    if (!collapsed) setExpandedGroupKey(active?.group.key ?? null);
  }, [pathname, collapsed, active?.group.key]);

  // 视口变化时收起悬浮弹层，避免 fixed 坐标错位
  useEffect(() => {
    const close = () => setHoveredKey(null);
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, []);

  function toggleCollapsed() {
    setCollapsed((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(SIDEBAR_KEY, next ? "collapsed" : "expanded");
      } catch {
        /* 忽略写入失败 */
      }
      return next;
    });
    setHoveredKey(null);
  }

  /** 导航点击接管：有未保存修改时 preventDefault 并弹确认框；disabled 项直接拦截 */
  function handleNavClick(
    e: React.MouseEvent<HTMLAnchorElement>,
    item: SubItem | { href: string; disabled?: boolean; external?: boolean }
  ) {
    if (item.disabled) {
      e.preventDefault();
      return;
    }
    if (pathname === item.href) {
      setMobileNavOpen(false);
      return;
    }
    e.preventDefault();
    guardNavigate(() => {
      setMobileNavOpen(false);
      router.push(item.href);
    });
  }

  /** 二级子项（展开模式） */
  function renderChild(item: SubItem, compact = false) {
    const itemActive = isActive(item.href) && active?.item.href === item.href;
    const cls = cn(
      "inline-flex items-center justify-start gap-3 whitespace-nowrap rounded-sm text-[15px] leading-[1.2] font-medium transition-all duration-[180ms] ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 w-full [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
      compact ? "px-[14px] py-[9px]" : "px-[14px] py-[10px]",
      item.disabled
        ? "opacity-45 cursor-not-allowed text-muted-foreground select-none"
        : "cursor-pointer hover:bg-sidebar-accent hover:text-accent-foreground",
      itemActive && !item.disabled && "bg-primary text-primary-foreground font-semibold hover:bg-primary/90 hover:text-primary-foreground"
    );
    const inner = (
      <>
        <item.icon className="h-4 w-4" />
        <span className="truncate">{t(item.key)}</span>
        {item.disabled && !compact && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{t("setting.soonBadge")}</span>
        )}
        {item.external && <ExternalLink className="h-3 w-3 opacity-60" />}
      </>
    );
    return item.disabled ? (
      <span key={item.href} title={t("setting.comingSoon")} className={cls} aria-disabled>
        {inner}
      </span>
    ) : (
      <Link
        key={item.href}
        href={item.href}
        onClick={(e) => handleNavClick(e, item)}
        aria-current={itemActive ? "page" : undefined}
        title={t(item.key)}
        className={cls}
      >
        {inner}
      </Link>
    );
  }

  /** 一级分组：单子项=直达链接；多子项=点击展开/收起 */
  function renderGroup(g: (typeof groups)[number]) {
    const groupActive = active?.group.key === g.key;
    const isExpanded = expandedGroupKey === g.key;

    // 单子项分组：直接渲染为链接
    if (g.items.length === 1) {
      const item = g.items[0];
      const cls = cn(
        "inline-flex items-center justify-start gap-3 whitespace-nowrap rounded-sm text-[15px] leading-[1.2] font-semibold transition-all duration-[180ms] ease-in-out w-full px-[14px] py-[10px] [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
        item.disabled
          ? "opacity-45 cursor-not-allowed text-muted-foreground select-none"
          : "cursor-pointer hover:bg-sidebar-accent hover:text-accent-foreground",
        !item.disabled && groupActive && "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
      );
      const inner = (
        <>
          <g.icon className="h-4 w-4" />
          <span className="truncate">{t(g.key)}</span>
          {item.external && <ExternalLink className="h-3 w-3 opacity-60" />}
        </>
      );
      return item.disabled ? (
        <span key={g.key} title={t("setting.comingSoon")} className={cls} aria-disabled>
          {inner}
        </span>
      ) : (
        <Link
          key={g.key}
          href={item.href}
          onClick={(e) => handleNavClick(e, item)}
          aria-current={groupActive ? "page" : undefined}
          title={t(g.key)}
          className={cls}
        >
          {inner}
        </Link>
      );
    }

    return (
      <div key={g.key} className="space-y-0.5">
        <button
          type="button"
          title={t(g.key)}
          onClick={() => setExpandedGroupKey((v) => (v === g.key ? null : g.key))}
          className={cn(
            "inline-flex items-center justify-start gap-3 whitespace-nowrap rounded-sm text-[15px] leading-[1.2] font-semibold transition-all duration-[180ms] ease-in-out w-full px-[14px] py-[10px] [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
            groupActive
              ? "bg-primary text-primary-foreground"
              : "text-foreground hover:bg-sidebar-accent hover:text-accent-foreground"
          )}
        >
          <g.icon className="h-4 w-4" />
          <span className="truncate">{t(g.key)}</span>
          <ChevronRight
            className={cn(
              "ml-auto h-4 w-4 transition-transform duration-[180ms]",
              isExpanded && "rotate-90"
            )}
          />
        </button>
        {isExpanded && (
          <div className="ml-3 mt-0.5 space-y-0.5 border-l border-border pl-3">
            {g.items.map((it) => renderChild(it))}
          </div>
        )}
      </div>
    );
  }

  /** 折叠模式：仅图标 + 悬浮 popover（与后台一致） */
  function renderCollapsedGroup(g: (typeof groups)[number]) {
    const groupActive = active?.group.key === g.key;
    const firstHref = g.items.find((it) => !it.disabled)?.href;

    return (
      <div
        key={g.key}
        className="relative"
        onMouseEnter={(e) => openCollapsedPopover(g.key, e.currentTarget, g.items.length)}
        onMouseLeave={() => setHoveredKey(null)}
        // 键盘可达：聚焦分组图标时同样展开弹层，焦点移到弹层内子项时保持打开
        onFocus={(e) => openCollapsedPopover(g.key, e.currentTarget, g.items.length)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHoveredKey(null);
        }}
      >
        {firstHref ? (
          <Link
            href={firstHref}
            onClick={(e) => handleNavClick(e, g.items[0])}
            title={t(g.key)}
            aria-label={t(g.key)}
            className={cn(
              "flex h-10 w-full items-center justify-center rounded-sm transition-all duration-[180ms] ease-in-out",
              groupActive
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-accent-foreground"
            )}
          >
            <g.icon className="h-5 w-5" />
          </Link>
        ) : (
          <span className="flex h-10 w-full cursor-not-allowed items-center justify-center rounded-sm text-muted-foreground/50">
            <g.icon className="h-5 w-5" />
          </span>
        )}
        {g.items.length > 1 && hoveredKey === g.key && popoverPos && (
          <div
            style={{ position: "fixed", top: popoverPos.top, left: popoverPos.left }}
            className="z-50 w-56 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-md border border-border bg-background p-2 shadow-lg"
          >
            <div className="mb-1 px-2 text-xs font-semibold text-foreground">{t(g.key)}</div>
            <div className="space-y-0.5">{g.items.map((it) => renderChild(it, true))}</div>
          </div>
        )}
      </div>
    );
  }

  /** 面包屑：个人设置 / 一级 / 二级 */
  const breadcrumbRoot = t("setting.breadcrumbRoot");
  const crumbGroup = active?.group ? t(active.group.key) : null;
  const crumbItem =
    active && active.group.items.length > 1 ? t(active.item.key) : null;

  return (
    // 锁视口高度：滚动只发生在侧栏 nav 与右侧 main（与 /admin 同款）
    <div className="flex h-dvh flex-col overflow-hidden bg-muted/20">
      {/* 顶部 56px 通栏 */}
      <header className="ui-select-none z-30 flex h-14 shrink-0 items-center justify-between border-b border-border bg-sidebar/95 px-3 backdrop-blur-md sm:px-4">
        <div className="flex items-center gap-2">
          {/* 桌面端：折叠/展开侧栏 */}
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={t("admin.dashboard.toggleSidebar")}
            className="hidden h-9 w-9 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted md:inline-flex"
          >
            <MenuIcon className="h-5 w-5" />
          </button>
          {/* 移动端：打开抽屉 */}
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label={t("nav.settings")}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted md:hidden"
          >
            <MenuIcon className="h-5 w-5" />
          </button>
          <Link href={homeHref} aria-label={t("nav.home")} className="shrink-0">
            <BrandMark />
          </Link>
        </div>
        <div className="flex items-center gap-1 sm:gap-2">
          <ThemeToggle />
          <Link
            href={homeHref}
            className="inline-flex items-center text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t("admin.login.backToSite")}
          </Link>
        </div>
      </header>

      {/* 移动端抽屉（同后台 spring 动画） */}
      <AnimatePresence>
        {mobileNavOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/50 md:hidden"
              onClick={() => setMobileNavOpen(false)}
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", damping: 30, stiffness: 300 }}
              className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-border bg-sidebar md:hidden"
              aria-label={t("nav.settings")}
            >
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
                <span className="text-[13px] font-semibold text-foreground">{breadcrumbRoot}</span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label={t("common.close")}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="h-5 w-5" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto px-3 py-3" aria-label={t("nav.settings")}>
                <div className="space-y-0.5">
                  {groups.map((g, i) => (
                    <div key={g.key} className={cn(i > 0 && "mt-2 border-t border-border/60 pt-2")}>
                      {renderGroup(g)}
                    </div>
                  ))}
                </div>
              </nav>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* 主体：侧栏 + 右侧（面包屑 + 独立滚动内容） */}
      <div className="flex min-h-0 flex-1">
        {/* 桌面侧栏 */}
        <aside
          className={cn(
            "hidden shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-[180ms] ease-in-out md:flex",
            collapsed ? "md:w-16" : "md:w-64"
          )}
        >
          <nav
            className={cn("min-h-0 flex-1 py-3", collapsed ? "px-2" : "overflow-y-auto overscroll-contain px-3")}
            aria-label={t("nav.settings")}
          >
            <div className="space-y-0.5">
              {groups.map((g, i) => (
                <div
                  key={g.key}
                  className={cn(i > 0 && !collapsed && "mt-2 border-t border-border/60 pt-2")}
                >
                  {collapsed ? renderCollapsedGroup(g) : renderGroup(g)}
                </div>
              ))}
            </div>
          </nav>
        </aside>

        {/* 右侧 */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* 面包屑通栏 */}
          <nav
            aria-label="Breadcrumb"
            className="ui-touch-xy flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-background px-4 text-xs text-muted-foreground md:px-8"
          >
            <Link href={lp("/setting/profile")} className="whitespace-nowrap hover:text-foreground">
              {breadcrumbRoot}
            </Link>
            {crumbGroup && (
              <>
                <ChevronRight className="mx-1 h-3 w-3 shrink-0" />
                <span className={cn("whitespace-nowrap", !crumbItem && "font-medium text-foreground")}>
                  {crumbGroup}
                </span>
              </>
            )}
            {crumbItem && (
              <>
                <ChevronRight className="mx-1 h-3 w-3 shrink-0" />
                <span className="whitespace-nowrap font-medium text-foreground">{crumbItem}</span>
              </>
            )}
          </nav>

          <main className="admin-surface flex-1 overflow-y-auto overscroll-contain p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:p-6">
            <div className="mx-auto w-full max-w-3xl">{children}</div>
            <p className="mt-10 pb-4 text-center font-mono text-xs text-muted-foreground/70">
              {APP_VERSION}
            </p>
          </main>
        </div>
      </div>
    </div>
  );
}
