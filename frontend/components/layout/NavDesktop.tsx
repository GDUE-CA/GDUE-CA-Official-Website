"use client";

/**
 * NavDesktop - 桌面端顶部导航栏
 * - 固定 header，三列 grid（左Logo / 中导航居中 / 右操作区）
 * - 半透明背景 + 底部细线（克制科技风），始终可辨识
 * - 导航树：首页 → 活动 → 社区▾（折叠父菜单，鼠标悬停展开 / 触屏点击切换）→ 关于我们
 * - 桌面端显示主题切换、语言切换、通知、用户菜单
 * - 移动端汉堡按钮触发 NavMobile 抽屉（由本组件持有 mobileOpen 状态并下传）
 *
 * 配套组件：NavMobile.tsx（移动端右侧抽屉，由本组件渲染）
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence, type Variants } from "framer-motion";
import Menu from "@/assets/icons/navigation/menu.svg";
import ChevronDown from "@/assets/icons/navigation/chevron-down.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { NavDropdownBar } from "@/components/layout/NavDropdown";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { NavMobile } from "@/components/layout/NavMobile";
import { UserMenu } from "@/components/layout/UserMenu";
import { BrandMark } from "@/components/shared/BrandMark";
import { cn } from "@/lib/utils";
import { navTransitionTypes } from "@/lib/navTransition";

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
const tailItems = [{ key: "nav.about", href: "/about" }] as const;

/** 鼠标移出「社区」后延迟收起，避免斜向移向面板时误关 */
const COMMUNITY_CLOSE_DELAY_MS = 120;

/**
 * 导航「按语言长度自适应」的参数
 *
 * 桌面导航是否放得下，不再由视口断点（md/lg）决定，而是实测三个区块的自然宽度之和：
 * 品牌标识 + 导航胶囊（按当前语言的实际标签宽度实测）+ 右侧操作区。
 * 这样 en-gb / de-de 这类长标签会提前收进汉堡菜单，zh-cn 这类短标签可以留到更窄。
 */
/** grid 的两处 gap-2（8px × 2） */
const NAV_GRID_GAP_PX = 8;
/** 判定余量：贴近临界时留一点呼吸空间，避免「刚好挤住」的观感 */
const NAV_FIT_SAFETY_PX = 24;
/** 右侧操作区未实测前的兜底宽度（3 个 36px 圆形按钮 + 用户胶囊） */
const ACTIONS_FALLBACK_PX = 216;

/** 「社区」面板：自左上角弹性缩放展开，子项依次错开淡入；收起时快速淡出 */
const communityMenuVariants: Variants = {
  closed: {
    opacity: 0,
    scale: 0.95,
    y: -6,
    transition: { duration: 0.12, ease: "easeIn" },
  },
  open: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: { type: "spring", stiffness: 520, damping: 32, staggerChildren: 0.04, delayChildren: 0.03 },
  },
};

const communityItemVariants: Variants = {
  closed: { opacity: 0, x: -6 },
  open: { opacity: 1, x: 0, transition: { duration: 0.18, ease: "easeOut" } },
};

export function NavDesktop() {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  /** 稳定引用：避免父组件滚动等状态更新导致抽屉副作用反复清理 / 重挂 */
  const closeMobile = useCallback(() => setMobileOpen(false), []);
  /** 页面滚动后导航加深阴影，避免玻璃条与内容糊在一起 */
  const [scrolled, setScrolled] = useState(false);
  /** 「社区」折叠菜单开关（默认收起） */
  const [communityOpen, setCommunityOpen] = useState(false);
  const communityRef = useRef<HTMLDivElement>(null);
  /** 最近一次按下「社区」按钮的指针类型：区分鼠标点击（保持展开）与触屏 / 键盘（切换） */
  const lastPointerType = useRef<string | null>(null);

  /* ---------- 按语言长度自适应：实测宽度决定桌面导航 or 汉堡菜单 ---------- */

  const navRef = useRef<HTMLElement>(null);
  /** 隐藏的测量层：与真实胶囊同字体、同内边距，只含文本，宽度即可代表胶囊所需宽度 */
  const probeRef = useRef<HTMLDivElement>(null);
  const brandRef = useRef<HTMLAnchorElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  /** 右侧操作区宽度（收起时被隐藏，只能缓存上一次实测值） */
  const actionsWidthRef = useRef<number>(ACTIONS_FALLBACK_PX);
  /** null = 尚未测量（首帧沿用原来的 md 断点，避免闪烁与 hydration 抖动） */
  const [desktopFits, setDesktopFits] = useState<boolean | null>(null);

  /**
   * 量一次：所需宽度 = 品牌 + 胶囊测量层 + 操作区 + 两处 grid gap
   * 与导航条实际可用宽度比较，决定是否收进汉堡菜单。
   * required 不依赖收起状态，所以放大 / 缩小的阈值天然一致，不会来回抖。
   */
  const measureFit = useCallback(() => {
    const nav = navRef.current;
    const probe = probeRef.current;
    const brand = brandRef.current;
    if (!nav || !probe || !brand) return;

    // 操作区只在展开时可见，能读到就读一次缓存起来
    const actions = actionsRef.current;
    if (actions && actions.offsetWidth > 0) {
      actionsWidthRef.current = actions.offsetWidth;
    }

    const styles = getComputedStyle(nav);
    const padX =
      parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
    const available = nav.clientWidth - padX;

    const required =
      brand.getBoundingClientRect().width +
      probe.getBoundingClientRect().width +
      actionsWidthRef.current +
      NAV_GRID_GAP_PX * 2;

    setDesktopFits(required + NAV_FIT_SAFETY_PX <= available);
  }, []);

  /** 语言变化后标签宽度会变（de-de / en-gb 明显更长），必须重算 */
  useLayoutEffect(() => {
    measureFit();
  }, [measureFit, locale]);

  /** 窗口被拖拽 / 分屏 / 侧栏展开等容器尺寸变化时重算 */
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureFit());
    ro.observe(nav);
    return () => ro.disconnect();
  }, [measureFit]);

  /** 系统字体加载完成后字形宽度会稳定，补测一次 */
  useEffect(() => {
    document.fonts?.ready.then(() => measureFit()).catch(() => {});
  }, [measureFit]);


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

  /** 路由变化时收起折叠菜单 */
  useEffect(() => {
    setCommunityOpen(false);
  }, [pathname]);

  /** 滚动超过 8px 后加深玻璃条阴影 */
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  /** 点击「社区」以外的区域或按 ESC 时收起折叠菜单 */
  useEffect(() => {
    if (!communityOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (communityRef.current && !communityRef.current.contains(e.target as Node)) {
        setCommunityOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCommunityOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [communityOpen]);

  /** 鼠标悬停展开、移出延迟收起（仅 mouse 指针；触屏 / 键盘仍走点击切换，避免悬停与点击互相抵消） */
  const hoverCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelHoverClose = () => {
    if (hoverCloseTimer.current) {
      clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  };
  const onCommunityPointerEnter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    cancelHoverClose();
    setCommunityOpen(true);
  };
  const onCommunityPointerLeave = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    cancelHoverClose();
    hoverCloseTimer.current = setTimeout(() => setCommunityOpen(false), COMMUNITY_CLOSE_DELAY_MS);
  };
  useEffect(() => cancelHoverClose, []);

  const linkClass = (active: boolean) =>
    cn(
      "relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-sm transition-all duration-200",
      active
        ? "bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white shadow-[0_8px_20px_-12px_hsl(199_94%_48%_/_0.65)]"
        : "text-muted-foreground hover:bg-white/45 hover:text-foreground dark:hover:bg-white/8"
    );

  return (
    <>
      <motion.header
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.4, ease: "easeOut" }}
        // 常驻导航栏：页面过渡时单独成组保持静止（见 globals.css persistent-nav）
        style={{ viewTransitionName: "persistent-nav" }}
        className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-5 sm:pt-4"
      >
        <nav
          ref={navRef}
          className={cn(
            "glass-panel glass-panel-strong relative mx-auto max-w-7xl px-2.5 transition-shadow duration-300 sm:px-4",
            scrolled && "shadow-[0_1px_0_hsl(0_0%_100%_/_0.7)_inset,0_22px_50px_-28px_hsl(204_55%_25%_/_0.45)]"
          )}
        >
          <div
            className={cn(
              "grid h-[60px] items-center gap-2",
              desktopFits === null
                ? "grid-cols-[1fr_auto] md:grid-cols-[1fr_auto_1fr]"
                : desktopFits
                  ? "grid-cols-[1fr_auto_1fr]"
                  : "grid-cols-[1fr_auto]"
            )}
          >
            {/* 左：品牌标识 */}
            <Link
              ref={brandRef}
              href={localePath("")}
              transitionTypes={navTransitionTypes(pathname, locale, "")}
              className="group flex w-fit shrink-0 items-center gap-2 rounded-full px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <BrandMark hideWordmarkOnMobile />
              <span
                aria-hidden="true"
                className="hidden h-1.5 w-1.5 rounded-full bg-signal opacity-0 transition-opacity duration-300 group-hover:opacity-100 lg:block"
              />
            </Link>

            {/* 测量层：不可见但照常参与布局，不占 grid 单元格（absolute），
                只用于读取「当前语言下桌面胶囊需要多宽」 */}
            <div
              ref={probeRef}
              aria-hidden="true"
              className="pointer-events-none invisible absolute left-0 top-0 flex w-max items-center gap-0.5 whitespace-nowrap rounded-full p-1 text-sm"
            >
              {[...navItems, { key: "nav.community", href: "" }, ...tailItems].map((item) => (
                <span
                  key={item.key}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2"
                >
                  {t(item.key)}
                  {item.key === "nav.community" && (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </span>
              ))}
            </div>

            {/* 中：桌面导航胶囊 */}
            <div
              className={cn(
                "shrink-0 items-center gap-0.5 justify-self-center whitespace-nowrap rounded-full border border-white/50 bg-white/38 p-1 backdrop-blur-xl dark:border-white/10 dark:bg-white/6",
                desktopFits === null
                  ? "hidden md:flex"
                  : desktopFits
                    ? "flex"
                    : "hidden"
              )}
            >
              {navItems.map((item) => (
                <Link
                  key={item.key}
                  href={localePath(item.href)}
                  transitionTypes={navTransitionTypes(pathname, locale, item.href)}
                  aria-current={isActive(item.href) ? "page" : undefined}
                  className={linkClass(isActive(item.href))}
                >
                  {t(item.key)}
                </Link>
              ))}

              {/* 社区：折叠父菜单（鼠标悬停展开；触屏 / 键盘点击父标题切换） */}
              <div
                ref={communityRef}
                className="relative"
                onPointerEnter={onCommunityPointerEnter}
                onPointerLeave={onCommunityPointerLeave}
              >
                <button
                  type="button"
                  onPointerDown={(e) => {
                    lastPointerType.current = e.pointerType;
                  }}
                  onClick={() => {
                    // 鼠标点击时菜单已由悬停展开，保持展开而非切换收起；键盘回车 / 触屏仍切换
                    if (lastPointerType.current === "mouse") setCommunityOpen(true);
                    else setCommunityOpen((v) => !v);
                    lastPointerType.current = null;
                  }}
                  aria-expanded={communityOpen}
                  aria-haspopup="menu"
                  className={cn("inline-flex items-center gap-1", linkClass(communityActive || communityOpen))}
                >
                  {t("nav.community")}
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 transition-transform duration-200 ease-out",
                      communityOpen && "rotate-180"
                    )}
                  />
                </button>
                <AnimatePresence>
                  {communityOpen && (
                    // pt-2 透明桥接按钮与面板之间的空隙，鼠标经过不触发移出
                    <div className="absolute left-1/2 top-full -translate-x-1/2 pt-2">
                      <motion.div
                        variants={communityMenuVariants}
                        initial="closed"
                        animate="open"
                        exit="closed"
                        style={{ transformOrigin: "top center" }}
                        className="glass-panel glass-panel-strong w-[17rem] p-1.5 shadow-2xl"
                        role="menu"
                      >
                        <p className="px-3 pb-1.5 pt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                          GDUECA / {t("nav.community")}
                        </p>
                        {communityItems.map((item) => (
                          <motion.div key={item.key} variants={communityItemVariants}>
                            <Link
                              href={localePath(item.href)}
                              transitionTypes={navTransitionTypes(pathname, locale, item.href)}
                              role="menuitem"
                              aria-current={isActive(item.href) ? "page" : undefined}
                              onClick={() => setCommunityOpen(false)}
                              className={cn(
                                "group flex items-center justify-between rounded-xl px-3 py-2.5 text-sm transition-colors",
                                isActive(item.href)
                                  ? "bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white"
                                  : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                              )}
                            >
                              {t(item.key)}
                              <span
                                aria-hidden="true"
                                className={cn(
                                  "text-xs transition-transform duration-200 group-hover:translate-x-0.5",
                                  isActive(item.href) ? "opacity-100" : "opacity-0"
                                )}
                              >
                                →
                              </span>
                            </Link>
                          </motion.div>
                        ))}
                      </motion.div>
                    </div>
                  )}
                </AnimatePresence>
              </div>

              {tailItems.map((item) => (
                <Link
                  key={item.key}
                  href={localePath(item.href)}
                  transitionTypes={navTransitionTypes(pathname, locale, item.href)}
                  aria-current={isActive(item.href) ? "page" : undefined}
                  className={linkClass(isActive(item.href))}
                >
                  {t(item.key)}
                </Link>
              ))}
            </div>

            {/* 右：操作区 */}
            <div className="flex items-center gap-1.5 justify-self-end">
              <div
                ref={actionsRef}
                className={cn(
                  "items-center gap-1.5",
                  desktopFits === null
                    ? "hidden md:flex"
                    : desktopFits
                      ? "flex"
                      : "hidden"
                )}
              >
                <div className="flex items-center gap-0.5 rounded-full border border-white/50 bg-white/38 p-1 backdrop-blur-xl dark:border-white/10 dark:bg-white/6">
                  <NavDropdownBar />
                  <NotificationBell />
                </div>
                <div className="inline-flex items-center">
                  <UserMenu />
                </div>
              </div>
              {/* 汉堡菜单按钮：桌面导航放不下时出现 */}
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "h-10 w-10 shrink-0 rounded-full border border-border/60 bg-card/50",
                  desktopFits === null
                    ? "md:hidden"
                    : desktopFits
                      ? "hidden"
                      : ""
                )}
                onClick={() => setMobileOpen(true)}
                aria-label={t("nav.menu")}
              >
                <Menu className="h-5 w-5" />
              </Button>
            </div>
          </div>
        </nav>
      </motion.header>

      {/* 移动端右侧抽屉（状态由桌面端汉堡按钮触发） */}
      <NavMobile open={mobileOpen} onClose={closeMobile} />
    </>
  );
}
