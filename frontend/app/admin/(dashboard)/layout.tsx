"use client";

/**
 * /admin/(dashboard) 布局：iKuai 爱快路由器风格单侧边栏可折叠后台
 *
 * 布局从上往下层级（规格 §6 硬性约束）：
 * 1) 【全局置顶红色 Break-Glass 警告横幅】横跨全宽，永远第一行，不可关闭
 * 2) 【顶部 Header 通栏】左：汉堡折叠按钮；中：留空；右：通知铃铛/语言切换/账号下拉
 * 3) 【主体】= 左侧单一可折叠 Sider + 右侧整块主内容区
 *
 * 侧边栏两种模式（点击汉堡切换，状态存 localStorage `gdueca-admin-sidebar`）：
 * - 完整展开模式（宽 w-64）：图标+文字；一级有子项时点击垂直展开子菜单（绝不新开第二列）
 * - 折叠窄栏模式（窄 w-16）：仅图标；悬浮一级图标弹出 popover 展示标题+全部子菜单，点击跳转
 *
 * 面包屑导航放置在右侧主内容区顶部。
 *
 * 路由守卫：未登录→/login；普通账号→403 Forbidden；BG+未初始化→/admin/setup；
 * admin/editor 未实名→/admin/realname；must_change_password→/admin/change-password。
 * 权限过滤仅界面层，接口权限由后端强制校验。
 */
import { Suspense, useEffect, useState, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import LayoutDashboard from "@/assets/icons/navigation/layout-dashboard.svg";
import LayoutGrid from "@/assets/icons/navigation/layout-grid.svg";
import Bell from "@/assets/icons/status/bell.svg";
import CalendarDays from "@/assets/icons/status/calendar-days.svg";
import Tags from "@/assets/icons/status/tags.svg";
import UsersIcon from "@/assets/icons/user/users.svg";
import Settings from "@/assets/icons/navigation/settings.svg";
import LogOut from "@/assets/icons/navigation/log-out.svg";
import Menu from "@/assets/icons/navigation/menu.svg";
import X from "@/assets/icons/action/x.svg";
import ExternalLink from "@/assets/icons/navigation/external-link.svg";
import ShieldCheck from "@/assets/icons/status/shield-check.svg";
import Megaphone from "@/assets/icons/status/megaphone.svg";
import Newspaper from "@/assets/icons/status/newspaper.svg";
import UsersRound from "@/assets/icons/user/users-round.svg";
import UserPlus from "@/assets/icons/user/user-plus.svg";
import MessageSquare from "@/assets/icons/status/message-square.svg";
import KeyRound from "@/assets/icons/status/key-round.svg";
import Fingerprint from "@/assets/icons/status/fingerprint.svg";
import BadgeCheck from "@/assets/icons/status/badge-check.svg";
import FileText from "@/assets/icons/status/file-text.svg";
import Globe from "@/assets/icons/navigation/globe.svg";
import ShieldBan from "@/assets/icons/status/shield-ban.svg";
import ShieldAlert from "@/assets/icons/status/shield-alert.svg";
import ScrollText from "@/assets/icons/status/scroll-text.svg";
import Trash2 from "@/assets/icons/action/trash-2.svg";
import FolderOpen from "@/assets/icons/navigation/folder-open.svg";
import FolderKanban from "@/assets/icons/navigation/folder-kanban.svg";
import Link2 from "@/assets/icons/navigation/link-2.svg";
import Mail from "@/assets/icons/status/mail.svg";
import UserCircle from "@/assets/icons/user/user-circle.svg";
import ChevronRight from "@/assets/icons/navigation/chevron-right.svg";
import ClipboardList from "@/assets/icons/action/clipboard-list.svg";
import MailPlus from "@/assets/icons/status/mail-plus.svg";
import Palette from "@/assets/icons/status/palette.svg";
import GraduationCap from "@/assets/icons/status/graduation-cap.svg";
import LifeBuoy from "@/assets/icons/status/life-buoy.svg";
import Database from "@/assets/icons/status/database.svg";
import Bug from "@/assets/icons/status/bug.svg";
import { LanguagePopover } from "@/components/layout/LanguagePopover";
import { motion, AnimatePresence } from "framer-motion";
import { useI18n } from "@/i18n/provider";
import { useLocalizedPath } from "@/lib/navigation";
import { type Locale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { BanModal } from "@/components/shared/BanModal";
import { BackgroundTaskFloat } from "@/components/notifications/BackgroundTaskFloat";
import { fetchMe } from "@/lib/api/auth";
import { fetchPermissionsMeta } from "@/lib/api/roles";
import { fetchOverview } from "@/lib/api/adminStats";
import { fetchPublicSettings } from "@/lib/api/system";
import { API_BASE_URL } from "@/lib/api/client";
import { clearLocalSession, isAdminRole, logout, saveSession, type AdminSession } from "@/lib/auth";
import {
  hasPermission,
  type PermissionModule,
  type PermissionOverrides,
} from "@/lib/permissions";
import { cn } from "@/lib/utils";

/** 折叠状态 localStorage 键 */
const SIDEBAR_KEY = "gdueca-admin-sidebar";

/** 二级菜单项 */
type SecondLevel = {
  key: string;
  href?: string;
  icon: typeof LayoutDashboard;
  modules?: PermissionModule[];
  placeholder?: boolean;
  /** 功能门禁：跟随 SystemSetting 布尔配置；false 时置灰 + tooltip（仍可点击） */
  gate?: "mail_system_ready";
};

/** 一级菜单项（V0.5.5 §3.1 起 10 项，顺序不可调换） */
type FirstLevel = {
  key: string;
  icon: typeof LayoutDashboard;
  /** 无二级时的直达路由 */
  href?: string;
  /** 整组角色守卫：设为 "admin" 时非管理员整组隐藏 */
  roleGuard?: "admin";
  /** 整组权限模块（用于无 href 时判定整组可见性；有 children 时按子项判定） */
  modules?: PermissionModule[];
  children?: SecondLevel[];
  /** 整组占位（业务未实现本轮不做） */
  placeholder?: boolean;
  /** V0.5.5 §3.3：功能门禁——跟随 SystemSetting 布尔配置；false 时置灰 + tooltip（仍可点击） */
  gate?: "mail_system_ready";
};

/**
 * 占位菜单是否展示（审计项 P2-10）。
 *
 * 未实现的入口（私信 / 跨活动报名汇总 / Break-Glass 状态页 / 专用本地化子页）
 * 默认隐藏：导航里点不到，管理员才不会误判成权限问题。
 * 需要用「置灰 + 建设中」预告时把开关打开（或接 feature flag）。
 */
const SHOW_PLACEHOLDER_NAV = false;

/** 二级项可见性：按有效权限判定（与既有逻辑一致） */
function canAccessSecond(
  item: SecondLevel,
  permCtx: {
    role: string;
    overrides: PermissionOverrides | null;
    rolePermissions: Record<string, string[]> | null;
    defaults: Record<string, Record<string, string[]>>;
  } | null
): boolean {
  if (!item.modules || item.modules.length === 0) return true;
  if (!permCtx) return false;
  return item.modules.some((m) => hasPermission(permCtx.role, permCtx.overrides, m, "view", permCtx.defaults, permCtx.rolePermissions));
}

/**
 * 一级菜单（V0.9 合并式重构版，对齐上游 Kirameku 后台的信息架构）：
 * 概览 → 审核 → 内容 → 站点 → 运营 → 成员 → 系统，共 7 组，取代原先 10 组混排。
 *
 * 分组口径（只按「人怎么找东西」分层，不再混用对象/流程/能力三种维度）：
 * - 审核：所有待办工单与申请（流程）
 * - 内容：站点上发布的实体内容（文章 / 说说 / 项目 / 媒体 / 回收站）
 * - 站点：页面结构与文案（首页 / 内容块 / 站点文案 / 学院数据 / 友链）
 * - 运营：对外发布动作（公告 / 活动 / 分类 / 招新 / 邮件推送）
 * - 成员：人与权限（成员 / 用户 / 角色）
 * - 系统：设置、外观、登录集成、安全、日志
 *
 * 命名口径：同类同后缀（管理 / 审核 / 设置 / 工单），去掉了「全局」「申请列表」
 * 这类冗词，也消除了「内容管理 / 内容块」「配置 / 基础站点」这种父子同名。
 * 说明：路由地址一律保持不变，?tab= 深链、权限模块名、面包屑反查均照旧可用。
 */
const firstLevelItems: FirstLevel[] = [
  // 1. 概览（无二级，直接仪表盘）
  {
    key: "admin.navLabel.dashboard",
    icon: LayoutDashboard,
    href: "/admin/dashboard",
    modules: ["dashboard"],
  },
  // 2. 审核：全部待办工单集中在这里，按「报名 → 身份 → 账号 → 反馈」排序
  {
    key: "admin.navLabel.review",
    icon: ClipboardList,
    children: [
      { key: "admin.navLabel.registrations", href: "/admin/review?tab=registrations", icon: ClipboardList, modules: ["review.registrations"] },
      { key: "admin.navLabel.clubApply", href: "/admin/club-apply", icon: UserPlus, modules: ["recruitment"] },
      { key: "admin.navLabel.schoolVerify", href: "/admin/school-verify", icon: GraduationCap, modules: ["review.school"] },
      { key: "admin.navLabel.realname", href: "/admin/realname-review", icon: BadgeCheck, modules: ["realname"] },
      { key: "admin.navLabel.resets", href: "/admin/review?tab=resets", icon: KeyRound, modules: ["review.resets"] },
      { key: "admin.navLabel.recovery", href: "/admin/review?tab=recovery", icon: LifeBuoy, modules: ["review.resets"] },
      { key: "admin.navLabel.bugs", href: "/admin/review?tab=bugs", icon: Bug, modules: ["review.bugs"] },
      { key: "admin.navLabel.reports", href: "/admin/audit/report", icon: ShieldAlert, modules: ["review.reports"] },
    ],
  },
  // 3. 内容：站点上"发出去的东西"
  {
    key: "admin.navLabel.content",
    icon: Newspaper,
    modules: ["blog"],
    children: [
      { key: "admin.navLabel.posts", href: "/admin/blog", icon: Newspaper, modules: ["blog"] },
      { key: "admin.navLabel.moments", href: "/admin/memo", icon: FileText, modules: ["memo"] },
      { key: "admin.navLabel.projects", href: "/admin/projects", icon: FolderKanban, modules: ["projects"] },
      { key: "admin.navLabel.media", href: "/admin/media", icon: FolderOpen, modules: ["media"] },
      { key: "admin.navLabel.recycle", href: "/admin/recycle", icon: Trash2 },
    ],
  },
  // 4. 站点：页面骨架与文案（不是"内容条目"，所以从内容组拆出来）
  {
    key: "admin.navLabel.site",
    icon: LayoutGrid,
    children: [
      { key: "admin.navLabel.hero", href: "/admin/content/hero", icon: Palette, modules: ["content"] },
      { key: "admin.navLabel.blocks", href: "/admin/content/club-intro", icon: FileText, modules: ["content"] },
      { key: "admin.navLabel.siteCopy", href: "/admin/site-content", icon: LayoutGrid, modules: ["content"] },
      { key: "admin.navLabel.collegeData", href: "/admin/sys-data", icon: Database, modules: ["settings"] },
      { key: "admin.navLabel.friends", href: "/admin/friends", icon: Link2, modules: ["content"] },
    ],
  },
  // 5. 运营：对外发布动作（公告 / 活动 / 招新 / 邮件）
  {
    key: "admin.navLabel.operations",
    icon: Megaphone,
    children: [
      { key: "admin.navLabel.announcements", href: "/admin/announcements", icon: Megaphone, modules: ["announcements"] },
      { key: "admin.navLabel.homeNotices", href: "/admin/announcements/home", icon: MessageSquare, modules: ["announcements"] },
      { key: "admin.navLabel.activities", href: "/admin/activities", icon: CalendarDays, modules: ["activities"] },
      { key: "admin.navLabel.activityCategories", href: "/admin/activity-categories", icon: Tags, modules: ["activities"] },
      { key: "admin.navLabel.recruitment", href: "/admin/recruitment", icon: UserPlus, modules: ["recruitment"] },
      { key: "admin.navLabel.mailpush", href: "/admin/mailpush", icon: Mail, gate: "mail_system_ready" },
    ],
  },
  // 6. 成员：人与权限（由原「用户管理」改名，避免和「用户列表」父子同名）
  {
    key: "admin.navLabel.people",
    icon: UsersRound,
    children: [
      { key: "admin.navLabel.members", href: "/admin/members", icon: UsersRound, modules: ["members"] },
      { key: "admin.navLabel.users", href: "/admin/users", icon: UsersIcon, modules: ["users"] },
      { key: "admin.navLabel.roles", href: "/admin/roles", icon: KeyRound, modules: ["roles"] },
      { key: "admin.navLabel.emailChange", href: "/admin/email-change-requests", icon: MailPlus, modules: ["review.emails"] },
    ],
  },
  // 7. 系统：设置 / 外观 / 集成 / 安全 / 日志（admin 角色）
  {
    key: "admin.navLabel.system",
    icon: Settings,
    roleGuard: "admin",
    modules: ["settings"],
    children: [
      { key: "admin.navLabel.siteSettings", href: "/admin/settings", icon: Settings, modules: ["settings"] },
      { key: "admin.navLabel.petAudit", href: "/admin/pet", icon: MessageSquare, modules: ["content"] },
      { key: "admin.navLabel.appearance", href: "/admin/themes", icon: Palette, modules: ["themes"] },
      { key: "admin.navLabel.oauth", href: "/admin/oauth", icon: KeyRound, modules: ["oauth"] },
      { key: "admin.navLabel.sso", href: "/admin/sso", icon: Fingerprint, modules: ["sso"] },
      { key: "admin.navLabel.bans", href: "/admin/security/bans", icon: ShieldBan, modules: ["security"] },
      { key: "admin.navLabel.accessControl", href: "/admin/security/access-control", icon: Globe, modules: ["security"] },
      { key: "admin.navLabel.securityQuestions", href: "/admin/security-questions", icon: ShieldCheck, modules: ["security_questions"] },
      { key: "admin.navLabel.systemReset", href: "/admin/system-reset", icon: ShieldAlert, modules: ["system_reset"] },
      { key: "admin.navLabel.auditLogs", href: "/admin/audit-logs", icon: ScrollText, modules: ["audit_logs"] },
    ],
  },
];

export default function AdminDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { t, locale } = useI18n();
  const lp = useLocalizedPath();
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<AdminSession | null>(null);
  const [permCtx, setPermCtx] = useState<{
    role: string;
    overrides: PermissionOverrides | null;
    rolePermissions: Record<string, string[]> | null;
    defaults: Record<string, Record<string, string[]>>;
  } | null>(null);
  const [checked, setChecked] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  /** Break-Glass 应急账号标记：启用顶部红横幅 + 账号下拉红标签 */
  const [isBreakGlass, setIsBreakGlass] = useState(false);
  /** 侧边栏折叠状态：false=展开宽栏，true=折叠窄栏；mount 时从 localStorage 读取 */
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  /** V0.5.5 §3.3：邮件收发模块门禁（公开系统配置 mail_system_ready；默认 false 置灰） */
  const [mailSystemReady, setMailSystemReady] = useState(false);

  /** 读取持久化的折叠状态（客户端才能读 localStorage）+ 公开系统配置（邮件门禁） */
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(SIDEBAR_KEY);
      if (v === "collapsed") setSidebarCollapsed(true);
    } catch {
      /* localStorage 不可用时忽略，默认展开 */
    }
    // 门禁状态跟随后端配置，前端绝不写死（V0.5.5 铁律 5）；失败静默保持默认 false
    fetchPublicSettings()
      .then((s) => setMailSystemReady(s.mail_system_ready))
      .catch(() => {});
  }, []);

  /** 切换侧边栏折叠/展开，并持久化 */
  function toggleSidebar() {
    setSidebarCollapsed((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(SIDEBAR_KEY, next ? "collapsed" : "expanded");
      } catch {
        /* 忽略写入失败 */
      }
      return next;
    });
  }

  /** 路由守卫：以后端校验结果为准（本地缓存可被篡改，不能作为授权依据） */
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchMe(), fetchPermissionsMeta().catch(() => null)])
      .then(([me, meta]) => {
        if (cancelled) return;
        const s = {
          username: me.username,
          role: me.role,
          realnameVerified: me.realname_verified,
        };
        saveSession(s);
        if (me.must_change_password) {
          router.replace(lp("/admin/change-password"));
          return;
        }
        // Break-Glass 应急账号 + 系统未初始化 → 强制进入初始化向导
        if (me.is_break_glass && me.must_setup) {
          router.replace(lp("/admin/setup"));
          return;
        }
        // 标记 BG 会话，启用顶部红横幅 + 账号下拉红标签
        if (me.is_break_glass) {
          setIsBreakGlass(true);
        }
        if (!isAdminRole(me.role)) {
          // 已登录但无后台权限：渲染 403（账号设置独立于后台，入口在 /setting）
          setForbidden(true);
          return;
        }
        // 实名守卫：admin/editor 未实名禁止进后台（super_admin 豁免）
        if (me.role !== "super_admin" && !me.realname_verified) {
          router.replace(lp("/admin/realname"));
          return;
        }
        setSession(s);
        setPermCtx({
          role: me.role,
          overrides: me.permission_overrides ?? null,
          rolePermissions: me.role_permissions ?? null,
          defaults: meta?.role_defaults ?? {},
        });
        if (me.avatar_url) {
          const base = API_BASE_URL.replace(/\/+$/, "");
          setAvatarUrl(
            me.avatar_url.startsWith("http")
              ? me.avatar_url
              : me.avatar_url.startsWith("/")
                ? `${base}${me.avatar_url}`
                : `${base}/${me.avatar_url}`
          );
        } else {
          setAvatarUrl(null);
        }
        setChecked(true);
      })
      .catch(() => {
        if (cancelled) return;
        // 身份校验失败一律清除本地缓存再跳登录页（401 会话失效、5xx、网络异常均如此）。
        // 仅清 401 会让缓存身份残留 → /login 读到残留身份又跳回本页 → 无限重定向循环。
        clearLocalSession();
        router.replace(lp("/login"));
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  /** 任意 API 返回 401 / 业务码 1002 时，统一清理会话快照并回登录页 */
  useEffect(() => {
    const onExpired = () => {
      clearLocalSession();
      router.replace(lp("/login"));
    };
    window.addEventListener("gdueca:session-expired", onExpired);
    return () => window.removeEventListener("gdueca:session-expired", onExpired);
  }, [router]);

  /** 退出登录 */
  async function handleLogout() {
    await logout();
    router.replace(lp("/login"));
  }

  /** 菜单项激活判断由 SidebarContent 内部 isItemActive 处理（V0.5.5 §3.1：支持 ?tab= 深链精确匹配） */

  // 非管理员访问后台：403 Forbidden
  if (forbidden) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-muted/20 px-4">
        <div className="w-full max-w-md text-center bg-background border border-border rounded-xl shadow-sm p-10">
          <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive mb-5">
            <ShieldBan className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold mb-2">
            {t("admin.dashboard.forbidden.title")}
          </h1>
          <p className="text-sm text-muted-foreground mb-8">
            {t("admin.dashboard.forbidden.description")}
          </p>
          <div className="flex items-center justify-center gap-3">
            <Button asChild>
              <Link href={lp("/setting/profile")}>
                <UserCircle className="h-4 w-4 mr-1.5" />
                {t("admin.dashboard.forbidden.goSetting")}
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/${locale}`}>
                <ExternalLink className="h-4 w-4 mr-1.5" />
                {t("admin.dashboard.forbidden.backHome")}
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // 等待登录态校验完成，避免闪烁未授权内容
  if (!checked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-muted-foreground">
        Loading…
      </div>
    );
  }

  return (
    // V0.5.5 §2：根容器锁死视口高度并关闭自身滚动——页面级滚动条只允许出现
    // 在左侧边栏 nav 层与右侧 main 内部（浏览器全局滚动条禁止出现）
    <div className="ui-select-none h-dvh overflow-hidden flex flex-col bg-muted/20">
      <BanModal />
      <BackgroundTaskFloat />
      {/* Layer 1: BG 顶部红条警告横幅（横跨全宽，永远第一行，不可关闭） */}
      {isBreakGlass && (
        <div className="shrink-0 bg-destructive text-destructive-foreground text-center text-sm font-medium px-4 py-2">
          {t("admin.breakGlass.bannerWarning")}
        </div>
      )}
      {/* Layer 2: 顶部 Header 通栏（底色跟随侧边栏，仅底部极淡分隔线；flex 子元素天然固定，不再用 sticky） */}
      <header className="h-14 shrink-0 border-b border-border bg-sidebar/95 backdrop-blur-md flex items-center justify-between px-3 sm:px-4 z-30">
        <div className="flex items-center gap-2">
          {/* 桌面端汉堡按钮：切换侧边栏折叠/展开 */}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleSidebar}
            aria-label={t("admin.dashboard.toggleSidebar")}
            className="hidden md:inline-flex"
          >
            <Menu className="h-5 w-5" />
          </Button>
          {/* 移动端汉堡按钮：打开抽屉 */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open menu"
            className="md:hidden"
          >
            <Menu className="h-5 w-5" />
          </Button>
        </div>
        <div className="flex items-center gap-1 sm:gap-2">
          <PendingBadge />
          <ThemeToggle />
          <LocaleSelect />
          <UserMenu
            t={t}
            session={session}
            avatarUrl={avatarUrl}
            isBreakGlass={isBreakGlass}
            onLogout={handleLogout}
          />
        </div>
      </header>

      {/* Layer 3: 主体 = 左侧单一可折叠 Sider + 右侧主内容区（各自独立滚动） */}
      <div className="flex-1 flex min-h-0">
        {/* 桌面侧边栏：单一可折叠；高度由 flex 拉伸继承（禁 sticky/calc，防布局跳动），
            内部滚动交给 SidebarContent 的 nav 层（本层不加 overflow，避免裁切折叠模式 popover） */}
        <aside
          className={cn(
            "hidden md:flex md:flex-col md:flex-none md:border-r md:border-border bg-sidebar transition-[width] duration-[180ms] ease-in-out",
            sidebarCollapsed ? "md:w-16" : "md:w-64"
          )}
        >
          {/* Suspense：SidebarContent 使用 useSearchParams（?tab= 深链），防 CSR bailout 报错 */}
          <Suspense fallback={null}>
            <SidebarContent
              t={t}
              locale={locale}
              permCtx={permCtx}
              pathname={pathname}
              mailSystemReady={mailSystemReady}
              collapsed={sidebarCollapsed}
            />
          </Suspense>
        </aside>

        {/* 移动端抽屉（默认展开模式，点击外部或导航后关闭） */}
        <AnimatePresence>
          {mobileNavOpen && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="md:hidden fixed inset-0 z-40 bg-black/50"
                onClick={() => setMobileNavOpen(false)}
              />
              <motion.aside
                initial={{ x: "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: "-100%" }}
                transition={{ type: "spring", damping: 30, stiffness: 300 }}
                className="md:hidden fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-sidebar border-r border-border flex flex-col"
              >
                <div className="h-14 flex items-center justify-end px-3 border-b border-border">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setMobileNavOpen(false)}
                    aria-label="Close menu"
                  >
                    <X className="h-5 w-5" />
                  </Button>
                </div>
                <Suspense fallback={null}>
                  <SidebarContent
                    t={t}
                    locale={locale}
                    permCtx={permCtx}
                    pathname={pathname}
                    mailSystemReady={mailSystemReady}
                    collapsed={false}
                    onNavigate={() => setMobileNavOpen(false)}
                  />
                </Suspense>
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        {/* 右侧主内容区（顶部面包屑固定 + 主内容独立滚动；V0.5.5 §2） */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className="shrink-0">
            <AdminBreadcrumb
              locale={locale}
              pathname={pathname}
              permCtx={permCtx}
            />
          </div>
          <main className="admin-surface ui-select-text flex-1 overflow-y-auto overscroll-contain p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:p-6">{children}</main>
        </div>
      </div>
    </div>
  );
}

/** 顶栏待办铃铛：待审报名 + 未关 Bug + 待处理重置，复用 overview 聚合（失败静默，点击直达审核中心） */
function PendingBadge() {
  const { t } = useI18n();
  const lp = useLocalizedPath();
  const [count, setCount] = useState(0);
  useEffect(() => {
    fetchOverview()
      .then((o) => setCount(o.registrations_pending + o.bugs_open + o.resets_pending))
      .catch(() => {});
  }, []);
  return (
    <Button asChild variant="ghost" size="icon" aria-label={t("admin.dashboard.pendingTodos")}>
      <Link href={lp("/admin/review")} className="relative">
        <Bell className="h-4 w-4" />
        {count > 0 && (
          <span className="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </Link>
    </Button>
  );
}

/** 顶栏语言切换：复用首页同款 LanguagePopover，地球图标按钮触发（移动端紧凑） */
function LocaleSelect() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <LanguagePopover
      open={open}
      onOpenChange={setOpen}
      anchor={
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("nav.language")}
          className="h-8 w-8"
          onClick={() => setOpen(true)}
        >
          <Globe className="h-4 w-4" />
        </Button>
      }
    />
  );
}

/**
 * 顶栏账号下拉菜单：头像+用户名，点击弹卡片（个人设置 / 登出）。
 * BG 会话时显示红色「BG」标签。
 */
function UserMenu({
  t,
  session,
  avatarUrl,
  isBreakGlass,
  onLogout,
}: {
  t: (k: string) => string;
  session: AdminSession | null;
  avatarUrl: string | null;
  isBreakGlass?: boolean;
  onLogout: () => void;
}) {
  const lp = useLocalizedPath();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 h-9 px-2 rounded-md text-sm transition-colors hover:bg-muted"
        aria-label={t("admin.dashboard.welcome")}
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={session?.username ?? "avatar"}
            className="h-7 w-7 shrink-0 rounded-full object-cover bg-secondary"
          />
        ) : (
          <UserCircle className="h-7 w-7 shrink-0 text-muted-foreground" />
        )}
        {/* BG 红标签（Layer 2 警告） */}
        {isBreakGlass && (
          <span className="inline-flex items-center rounded-md bg-destructive px-1.5 py-0.5 text-[10px] font-semibold text-destructive-foreground">
            BG
          </span>
        )}
        <ChevronRight
          className={cn(
            "h-4 w-4 text-muted-foreground transition-transform",
            open && "rotate-90"
          )}
        />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 top-full z-50 mt-1 w-48 rounded-md border border-border bg-background shadow-lg overflow-hidden"
          >
            <Link
              href={lp("/setting/profile")}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted"
            >
              <UserCircle className="h-4 w-4" />
              {t("admin.dashboard.forbidden.goSetting")}
            </Link>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-muted text-left"
            >
              <LogOut className="h-4 w-4" />
              {t("admin.dashboard.logout")}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * 侧边栏内容（桌面/移动复用）。
 * - collapsed=false（展开宽栏）：图标+文字；一级有子项时点击垂直展开子菜单（绝不新开第二列）
 * - collapsed=true（折叠窄栏）：仅图标；悬浮一级图标弹出 popover 展示标题+全部子菜单
 * 折叠模式下点击有 children 的一级图标，跳转首个可见子项。
 */
function SidebarContent({
  t,
  locale,
  permCtx,
  pathname,
  mailSystemReady,
  onNavigate,
  collapsed = false,
}: {
  t: (k: string) => string;
  locale: Locale;
  permCtx: {
    role: string;
    overrides: PermissionOverrides | null;
    rolePermissions: Record<string, string[]> | null;
    defaults: Record<string, Record<string, string[]>>;
  } | null;
  pathname: string;
  /** V0.5.5 §3.3：邮件模块门禁开关（跟随后端 SystemSetting，前端不写死） */
  mailSystemReady: boolean;
  onNavigate?: () => void;
  collapsed?: boolean;
}) {
  const lp = useLocalizedPath();
  const isAdmin = permCtx ? isAdminRole(permCtx.role) : false;
  // ?tab= 深链精确匹配激活态（V0.5.5 §3.1：审核中心多个子项共用 /admin/review）
  const searchParams = useSearchParams();
  /** 当前展开的一级项 key（仅展开模式生效；折叠模式用 popover） */
  const [expandedFirst, setExpandedFirst] = useState<string | null>(null);
  /** 折叠模式下当前悬浮的一级项 key（控制 popover 显示） */
  const [hoveredFirst, setHoveredFirst] = useState<string | null>(null);

  /**
   * 菜单项激活判断：href 可能带查询串（/admin/review?tab=bugs）。
   * - 路径部分：pathname 前缀匹配
   * - 查询部分：逐参数精确匹配（无查询串时仅路径匹配）
   */
  function isItemActive(href: string): boolean {
    const [path, query] = href.split("?");
    if (!pathname.startsWith(path)) return false;
    if (!query) return true;
    for (const [k, v] of new URLSearchParams(query)) {
      if (searchParams.get(k) !== v) return false;
    }
    return true;
  }

  /** 过滤后的有效一级项（角色守卫 + 子项权限过滤后非空）。
   *  href 在此统一本地化为 /{locale}/admin/... */
  const visibleFirstLevel: (FirstLevel & {
    visibleChildren: (SecondLevel & { href?: string })[];
  })[] = firstLevelItems
    .filter((fl) => !fl.roleGuard || isAdmin)
    .map((fl) => {
      if (fl.placeholder || !fl.children) return { ...fl, visibleChildren: [] };
      const visibleChildren = fl.children
        .filter((c) => canAccessSecond(c, permCtx))
        .filter((c) => SHOW_PLACEHOLDER_NAV || !c.placeholder)
        .map((c) => (c.href ? { ...c, href: lp(c.href) } : c));
      return { ...fl, visibleChildren };
    })
    .filter((fl) => {
      if (fl.placeholder) return SHOW_PLACEHOLDER_NAV;
      if (fl.visibleChildren.length > 0) return true;
      if (fl.href) {
        if (!fl.modules || fl.modules.length === 0) return true;
        return permCtx
          ? fl.modules.some((m) => hasPermission(permCtx.role, permCtx.overrides, m, "view", permCtx.defaults, permCtx.rolePermissions))
          : false;
      }
      return false;
    });

  /** 当前激活的一级项 = 其直达 href 或任一子项 href 命中（含 ?tab= 精确匹配）的项 */
  const activeFirstLevel = visibleFirstLevel.find((fl) => {
    if (fl.href && isItemActive(lp(fl.href))) return true;
    return fl.visibleChildren.some((c) => c.href && isItemActive(c.href));
  });

  /** 初始展开 active 一级项（仅展开模式；折叠模式不展开，靠 popover） */
  useEffect(() => {
    if (!collapsed && activeFirstLevel) {
      setExpandedFirst(activeFirstLevel.key);
    }
    if (collapsed) {
      setExpandedFirst(null);
    }
  }, [collapsed, activeFirstLevel?.key]);

  /** 一级项的落地链接：有 children 时跳首个可见子项；占位/无则 undefined */
  function firstLevelHref(
    fl: typeof visibleFirstLevel[number]
  ): string | undefined {
    if (fl.placeholder) return undefined;
    if (fl.href) return lp(fl.href);
    const firstChild = fl.visibleChildren.find((c) => c.href);
    return firstChild?.href;
  }

  /** 渲染单个二级项 */
  function renderSecondItem(item: SecondLevel & { href?: string }) {
    // 二级项同样支持功能门禁（如「邮件推送」跟随后端 mail_system_ready）
    const gated = item.gate === "mail_system_ready" && !mailSystemReady;
    if (item.placeholder || !item.href) {
      return (
        <span
          key={item.key}
          title={t(item.key)}
          aria-disabled="true"
          className="inline-flex items-center justify-start gap-3 whitespace-nowrap rounded-sm text-[15px] leading-[1.2] font-medium w-full px-[14px] py-[10px] text-muted-foreground/50 cursor-not-allowed select-none"
        >
          <item.icon className="h-4 w-4 shrink-0" />
          <span className="truncate">{t(item.key)}</span>
        </span>
      );
    }
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={onNavigate}
        title={gated ? t("admin.nav.mailpush.tooltip") : t(item.key)}
        className={cn(
          "inline-flex items-center justify-start gap-3 whitespace-nowrap rounded-sm text-[15px] leading-[1.2] font-medium transition-all duration-[180ms] ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 cursor-pointer [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
          "hover:bg-sidebar-accent hover:text-accent-foreground",
          "w-full px-[14px] py-[10px]",
          gated
            ? "text-muted-foreground/50"
            : isItemActive(item.href)
              ? "bg-primary text-primary-foreground font-semibold hover:bg-primary/90 hover:text-primary-foreground"
              : "text-muted-foreground"
        )}
      >
        <item.icon className="h-4 w-4" />
        <span className="truncate">{t(item.key)}</span>
      </Link>
    );
  }

  /** 渲染一级项 */
  function renderFirstItem(fl: typeof visibleFirstLevel[number]) {
    const href = firstLevelHref(fl);
    const isActiveItem = fl === activeFirstLevel;
    const isPlaceholder = fl.placeholder || !href;
    const hasChildren = fl.visibleChildren.length > 0;
    const isExpanded = expandedFirst === fl.key;
    // V0.5.5 §3.3：门禁未放行 → 视觉置灰但仍可点击，悬浮显示 tooltip 引导文案
    const gated = fl.gate === "mail_system_ready" && !mailSystemReady;

    // 折叠模式：仅图标 + 悬浮 popover
    if (collapsed) {
      if (isPlaceholder) {
        return (
          <span
            key={fl.key}
            title={t("admin.common.comingSoon")}
            aria-disabled="true"
            className="flex items-center justify-center w-full h-10 rounded-md text-muted-foreground/50 cursor-not-allowed select-none"
          >
            <fl.icon className="h-5 w-5" />
          </span>
        );
      }
      return (
        <div
          key={fl.key}
          className="relative"
          onMouseEnter={() => setHoveredFirst(fl.key)}
          onMouseLeave={() => setHoveredFirst(null)}
        >
          <Link
            href={href!}
            onClick={onNavigate}
            title={gated ? t("admin.nav.mailpush.tooltip") : t(fl.key)}
            className={cn(
              "flex items-center justify-center w-full h-10 rounded-sm transition-all duration-[180ms] ease-in-out",
              isActiveItem && !gated
                ? "bg-primary text-primary-foreground"
                : gated
                  ? "text-muted-foreground/50"
                  : "text-muted-foreground hover:bg-sidebar-accent hover:text-accent-foreground"
            )}
          >
            <fl.icon className="h-5 w-5" />
          </Link>
          {/* popover：悬浮一级图标展示标题+全部子菜单 */}
          {hasChildren && hoveredFirst === fl.key && (
            <div className="absolute left-full top-0 ml-2 z-50 min-w-48 rounded-md border border-border bg-background shadow-lg p-2">
              <div className="mb-1 px-2 text-xs font-semibold text-foreground">
                {t(fl.key)}
              </div>
              <div className="space-y-0.5">
                {fl.visibleChildren.map(renderSecondItem)}
              </div>
            </div>
          )}
        </div>
      );
    }

    // 展开模式：图标+文字；有 children 时点击展开/收起子菜单垂直向下
    return (
      <div key={fl.key} className="space-y-0.5">
        {isPlaceholder ? (
          <span
            title={t(fl.key)}
            aria-disabled="true"
            className="inline-flex items-center justify-start gap-3 whitespace-nowrap rounded-sm text-[15px] leading-[1.2] font-medium w-full px-[14px] py-[10px] text-muted-foreground/50 cursor-not-allowed select-none"
          >
            <fl.icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{t(fl.key)}</span>
          </span>
        ) : hasChildren ? (
          <button
            type="button"
            title={t(fl.key)}
            onClick={() =>
              setExpandedFirst((v) => (v === fl.key ? null : fl.key))
            }
            className={cn(
              "inline-flex items-center justify-start gap-3 whitespace-nowrap rounded-sm text-[15px] leading-[1.2] font-semibold transition-all duration-[180ms] ease-in-out w-full px-[14px] py-[10px] [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
              isActiveItem
                ? "bg-primary text-primary-foreground"
                : "text-foreground hover:bg-sidebar-accent hover:text-accent-foreground"
            )}
          >
            <fl.icon className="h-4 w-4" />
            <span className="truncate">{t(fl.key)}</span>
            <ChevronRight
              className={cn(
                "ml-auto h-4 w-4 transition-transform duration-[180ms]",
                isExpanded && "rotate-90"
              )}
            />
          </button>
        ) : (
          <Link
            href={href!}
            onClick={onNavigate}
            title={gated ? t("admin.nav.mailpush.tooltip") : t(fl.key)}
            className={cn(
              "inline-flex items-center justify-start gap-3 whitespace-nowrap rounded-sm text-[15px] leading-[1.2] font-semibold transition-all duration-[180ms] ease-in-out cursor-pointer [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
              "hover:bg-sidebar-accent hover:text-accent-foreground w-full px-[14px] py-[10px]",
              isActiveItem && !gated
                ? "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                : gated
                  ? "text-muted-foreground/50"
                  : "text-foreground"
            )}
          >
            <fl.icon className="h-4 w-4" />
            <span className="truncate">{t(fl.key)}</span>
          </Link>
        )}
        {/* 展开模式下子菜单垂直向下展开（绝不新开第二列） */}
        {hasChildren && isExpanded && (
          <div className="pl-3 mt-0.5 space-y-0.5 border-l border-border ml-3">
            {fl.visibleChildren.map(renderSecondItem)}
          </div>
        )}
      </div>
    );
  }

  return (
    <nav
      className={cn(
        "flex-1 min-h-0 py-3",
        // 折叠模式不裁切 overflow，让 popover 能溢出 aside 边界显示
        // 展开模式 overflow-y-auto + overscroll-contain，让长子菜单可独立滚动且不向主区链入（V0.5.5 §2）
        collapsed ? "px-2" : "px-3 overflow-y-auto overscroll-contain"
      )}
    >
      <div className="space-y-0.5">
        {visibleFirstLevel.map((fl, i) => (
          <div
            key={fl.key}
            className={cn(
              i > 0 && !collapsed && "mt-2 pt-2 border-t border-border/60"
            )}
          >
            {renderFirstItem(fl)}
          </div>
        ))}
      </div>
    </nav>
  );
}

/**
 * 面包屑导航：放置在右侧主内容区顶部。
 * 从 pathname 反查当前一级 / 二级菜单项，生成 管理后台 / 一级 / 二级 面包屑。
 * 内层使用 useSearchParams（审核中心 ?tab= 深链），故用 Suspense 包裹防 CSR bailout。
 */
function AdminBreadcrumb(props: {
  locale: Locale;
  pathname: string;
  permCtx: {
    role: string;
    overrides: PermissionOverrides | null;
    rolePermissions: Record<string, string[]> | null;
    defaults: Record<string, Record<string, string[]>>;
  } | null;
}) {
  return (
    <Suspense fallback={<div className="h-10 shrink-0 border-b border-border bg-background" />}>
      <AdminBreadcrumbInner {...props} />
    </Suspense>
  );
}

function AdminBreadcrumbInner({
  locale,
  pathname,
  permCtx,
}: {
  locale: Locale;
  pathname: string;
  permCtx: {
    role: string;
    overrides: PermissionOverrides | null;
    rolePermissions: Record<string, string[]> | null;
    defaults: Record<string, Record<string, string[]>>;
  } | null;
}) {
  const { t, messages } = useI18n();
  const lp = useLocalizedPath();
  const isAdmin = permCtx ? isAdminRole(permCtx.role) : false;
  const searchParams = useSearchParams();

  /** 面包屑命中：path 前缀 + query 精确（无 query 的 href 仅判路径） */
  function hrefMatches(rawHref: string): boolean {
    const localized = lp(rawHref);
    const [path, query] = localized.split("?");
    if (!pathname.startsWith(path)) return false;
    if (!query) return true;
    for (const [k, v] of new URLSearchParams(query)) {
      if (searchParams.get(k) !== v) return false;
    }
    return true;
  }

  /**
   * 翻译 helper：先 t() 标准查找；失败（返回 key 本身）则尝试把末尾多段
   * 合并为字面量带点 key 直接访问父对象（兼容 i18n 字典里 "users.list"
   * 这种字面量 key，标准 split('.') 解析会失败）。
   */
  function label(key: string): string {
    const v = t(key);
    if (v !== key) return v;
    const parts = key.split(".");
    for (let i = parts.length - 1; i > 0; i--) {
      const literal = parts.slice(i).join(".");
      const parentPath = parts.slice(0, i);
      let parent: unknown = messages;
      for (const p of parentPath) {
        if (parent && typeof parent === "object" && p in (parent as Record<string, unknown>)) {
          parent = (parent as Record<string, unknown>)[p];
        } else {
          parent = undefined;
          break;
        }
      }
      if (parent && typeof parent === "object" && literal in (parent as Record<string, unknown>)) {
        const v2 = (parent as Record<string, unknown>)[literal];
        if (typeof v2 === "string") return v2;
      }
    }
    return key;
  }

  /** 反查当前一级 / 二级（与 SidebarContent 同过滤逻辑）。
   *  优先 query 精确匹配（/admin/review?tab=bugs）；同路径但无 query 命中时
   *  （如裸 /admin/review），回退该路径第一个可见子项。 */
  let matchedFirst: FirstLevel | null = null;
  let matchedSecond: SecondLevel | null = null;
  let pathFallback: { fl: FirstLevel; c: SecondLevel } | null = null;
  for (const fl of firstLevelItems) {
    if (fl.roleGuard && !isAdmin) continue;
    if (fl.href && hrefMatches(fl.href)) {
      matchedFirst = fl;
      break;
    }
    if (fl.children) {
      const visibleChildren = fl.children.filter((c) =>
        canAccessSecond(c, permCtx)
      );
      for (const c of visibleChildren) {
        if (!c.href) continue;
        if (hrefMatches(c.href)) {
          if (c.href.includes("?")) {
            matchedFirst = fl;
            matchedSecond = c;
            break;
          }
          if (!pathFallback) pathFallback = { fl, c };
        }
      }
      if (matchedFirst) break;
    }
  }
  if (!matchedFirst && pathFallback) {
    matchedFirst = pathFallback.fl;
    matchedSecond = pathFallback.c;
  }

  return (
    <nav
      aria-label="Breadcrumb"
      className="ui-touch-xy flex items-center h-10 px-4 md:px-8 border-b border-border bg-background text-xs text-muted-foreground overflow-x-auto"
    >
      <Link
        href={`/${locale}`}
        className="hover:text-foreground whitespace-nowrap"
      >
        {label("admin.dashboard.title")}
      </Link>
      {matchedFirst && (
        <>
          <ChevronRight className="h-3 w-3 mx-1 shrink-0" />
          <span
            className={cn(
              "whitespace-nowrap",
              !matchedSecond && "text-foreground font-medium"
            )}
          >
            {label(matchedFirst.key)}
          </span>
        </>
      )}
      {matchedSecond && (
        <>
          <ChevronRight className="h-3 w-3 mx-1 shrink-0" />
          <span className="text-foreground font-medium whitespace-nowrap">
            {label(matchedSecond.key)}
          </span>
        </>
      )}
    </nav>
  );
}
