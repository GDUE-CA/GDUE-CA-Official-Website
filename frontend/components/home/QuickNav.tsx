"use client";

/**
 * QuickNav - 首页快速导航（编号宫格）
 * 4 个入口：项目、活动、招新、博客；桌面 4 列 / 手机 2 列，1px 细线分隔
 * 点击后前进滑入栏目页，卡片标题与栏目页大标题做共享元素过渡（page-title-*）
 */
import { ViewTransition } from "react";
import Link from "next/link";
import ArrowUpRight from "@/assets/icons/navigation/arrow-up-right.svg";
import { useI18n } from "@/i18n/provider";

export function QuickNav() {
  const { locale, t } = useI18n();

  const items = [
    { title: t("home.quickNav.projectsTitle"), desc: t("home.quickNav.projectsDesc"), href: "/projects" },
    { title: t("home.quickNav.eventsTitle"), desc: t("home.quickNav.eventsDesc"), href: "/events" },
    { title: t("home.quickNav.joinTitle"), desc: t("home.quickNav.joinDesc"), href: "/join" },
    { title: t("home.quickNav.blogTitle"), desc: t("home.quickNav.blogDesc"), href: "/blog" },
  ];

  return (
    <section
      aria-labelledby="quicknav-title"
      className="page-shell page-section"
    >
      <div className="section-head">
        <h2 id="quicknav-title" className="section-title">
          {t("home.quickNav.title")}
        </h2>
        <p className="section-sub">{t("home.quickNav.subtitle")}</p>
      </div>
      <ul className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
        {items.map((item, i) => (
          <li key={item.href}>
            <Link
              href={`/${locale}${item.href}`}
              transitionTypes={["nav-forward"]}
              className="glass-panel card-interactive group relative flex h-[148px] flex-col justify-between overflow-hidden p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-[168px] md:px-5 md:py-5"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-signal/10 blur-2xl transition-opacity duration-300 group-hover:opacity-80"
              />
              <div className="relative flex items-center justify-between">
                <span className="ui-select-none font-mono text-[11px] tracking-[0.14em] text-muted-foreground">
                  0{i + 1}
                </span>
                <span className="grid h-8 w-8 place-items-center rounded-full border border-border/60 bg-card/50 transition-colors group-hover:bg-gradient-to-br group-hover:from-sky-500 group-hover:to-sky-700 group-hover:text-white">
                  <ArrowUpRight
                    aria-hidden="true"
                    className="h-4 w-4 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                  />
                </span>
              </div>
              <div className="relative flex flex-col gap-1">
                <ViewTransition
                  name={`page-title-${item.href.slice(1)}`}
                  share="text-morph"
                  default="none"
                >
                  <h3 className="ui-select-none text-base font-semibold tracking-tight md:text-[19px]">{item.title}</h3>
                </ViewTransition>
                <p className="text-[13px] leading-snug text-muted-foreground md:text-sm">{item.desc}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
