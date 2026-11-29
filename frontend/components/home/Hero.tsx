"use client";

/**
 * Hero - 首页横幅区（克制科技风 · 动态软编码）
 *
 * V0.6.1 需求3：文本 / 按钮 / 统计卡片 / 背景图全部由后端 Hero 配置驱动（props 传入），
 * 前端不再硬编码。文案为空时回退 i18n 文案；背景图加载失败降级为纯色背景。
 * 左：眉题 + 大标题 + 口号 + 简介 + 行动按钮；右：2×2 数据格（细线分隔）。
 */
import Link from "next/link";
import type { CSSProperties } from "react";
import ArrowRight from "@/assets/icons/navigation/arrow-right.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { CountUp } from "@/components/shared/CountUp";
import { useSiteConfig } from "@/components/shared/SiteConfigProvider";
import { OptimizedImg } from "@/components/shared/OptimizedImg";
import { pickI18n } from "@/lib/i18n-text";
import type { HeroPublic, HeroPublicButton } from "@/types/api";

/**
 * 首屏入场用 CSS 动画（globals.css 的 .reveal-up）而不是 framer-motion：
 * motion 的 initial 会写进 SSR 的 style="opacity:0"，JS 到齐前首屏是透明的，
 * dev 首访 / 弱网 / 老设备上就是"半张空页面"。CSS 动画不依赖 JS 何时执行完。
 */
const revealStyle = (delayMs: number) =>
  ({ "--reveal-delay": `${delayMs}ms` }) as CSSProperties;

/** 站内相对路径补上当前 locale 前缀；绝对地址（http(s)）原样使用 */
function resolveHref(href: string, locale: string): string {
  if (href.startsWith("/")) return `/${locale}${href}`;
  return href;
}

export function Hero({ hero }: { hero: HeroPublic }) {
  const { locale, t } = useI18n();
  const { brand } = useSiteConfig();

  const bgUrl = hero.background_url;
  // 背景图失效由 CSS 兜底（图片层压在渐变之下），不再挂 onError 状态，避免首屏多一次重渲染
  const showBg = !!bgUrl;

  // 后端未返回按钮时（如接口不可用）回退为 i18n 标准入口，保证行动区不空白
  const buttons: HeroPublicButton[] =
    hero.buttons.length > 0
      ? hero.buttons
      : [
          { id: "join-club", label: t("register.clubTitle"), href: "/join?mode=club", variant: "default", enabled: true },
          { id: "join-event", label: t("register.eventTitle"), href: "/join?mode=event", variant: "outline", enabled: true },
          { id: "about", label: t("nav.about"), href: "/about", variant: "outline", enabled: true },
        ];

  return (
    <section className="relative overflow-hidden">
      <div className="page-shell pb-10 pt-4 md:pb-16 md:pt-6">
        <div className="glass-panel relative overflow-hidden rounded-[30px] px-5 py-8 md:px-10 md:py-12 lg:px-14 lg:py-14">
          <span
            aria-hidden="true"
            className="palette-rule pointer-events-none absolute inset-x-8 top-0 md:inset-x-12"
          />
          {/* 背景图：低透明度 + 模糊，压在玻璃面板下方；加载失败自动降级为环境光 */}
          {showBg && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{ opacity: Math.min(Math.max(hero.background_opacity, 0), 100) / 100 }}
            >
              <OptimizedImg
                src={bgUrl}
                alt=""
                sizes="100vw"
                priority
                decorative
                className="object-cover hero-bg-media"
                style={{ filter: `blur(${Math.min(Math.max(hero.background_blur, 0), 24)}px)` }}
              />
              <div className="absolute inset-0 bg-gradient-to-r from-background/90 via-background/60 to-background/90" />
            </div>
          )}

          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-24 top-1/4 h-72 w-72 rounded-full bg-signal/15 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-20 -top-24 h-80 w-80 rounded-full bg-accent-2/5 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 right-1/4 h-64 w-64 rounded-full bg-accent-3/12 blur-3xl"
          />

          <div className="relative grid gap-10 lg:grid-cols-12 lg:items-center lg:gap-14">
            <div className="flex flex-col items-start lg:col-span-7">
              {/* 眉题：学校 · 校区 */}
              <p
                className="glass-chip reveal-up gap-2.5 pr-3.5 text-[11px] md:text-xs"
                style={revealStyle(0)}
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-signal shadow-[0_0_0_3px_hsl(var(--signal)/0.18)]" />
                {hero.eyebrow || t("home.hero.eyebrow")}
              </p>

              <h1
                className="hero-display-title text-gradient reveal-up mt-5 max-w-[13ch] text-balance md:mt-7"
                style={revealStyle(50)}
              >
                {hero.title || t("home.hero.title")}
              </h1>

              <p
                className="reveal-up mt-4 max-w-[34ch] text-lg font-medium leading-snug text-muted-foreground md:mt-5 md:text-2xl"
                style={revealStyle(100)}
              >
                {hero.subtitle || t("home.hero.subtitle")}
              </p>

              <p
                className="reveal-up mt-4 max-w-xl text-[15px] leading-relaxed text-muted-foreground md:mt-5 md:text-[17px] md:leading-[1.75]"
                style={revealStyle(150)}
              >
                {hero.description || t("home.hero.description")}
              </p>

              {buttons.length > 0 && (
                <div
                  className="reveal-up mt-7 flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap md:mt-9"
                  style={revealStyle(200)}
                >
                  {buttons.map((btn, i) => (
                    <Button
                      key={btn.id || `hero-btn-${i}`}
                      asChild
                      size="lg"
                      variant={btn.variant === "outline" ? "outline" : "default"}
                      className={i === 0 ? "shadow-[0_14px_30px_-16px_hsl(var(--foreground)/0.55)]" : undefined}
                    >
                      <Link href={resolveHref(btn.href, locale)} transitionTypes={["nav-forward"]}>
                        {btn.label || btn.href}
                        {i === 0 && btn.variant !== "outline" && <ArrowRight />}
                      </Link>
                    </Button>
                  ))}
                </div>
              )}
            </div>

            {/* 右侧：社团名片（品牌来自 site_config，统计来自 Hero 配置） */}
            <div className="lg:col-span-5 reveal-up" style={revealStyle(250)}>
              <div className="glass-panel-strong relative overflow-hidden rounded-[26px] p-3.5">
                <div className="relative h-44 overflow-hidden rounded-[20px] border border-white/30 bg-[radial-gradient(120%_120%_at_18%_0%,hsl(199_94%_50%_/_0.32),transparent_55%),radial-gradient(110%_120%_at_92%_100%,hsl(198_93%_60%_/_0.28),transparent_58%),linear-gradient(145deg,hsl(199_94%_48%_/_0.14),hsl(201_96%_32%_/_0.08))] dark:border-white/10 md:h-48">
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 opacity-50 [background-image:radial-gradient(circle_at_1px_1px,hsl(0_0%_100%_/_0.24)_1px,transparent_0)] [background-size:18px_18px]"
                  />
                  <div className="absolute left-1/2 top-1/2 h-36 w-36 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/40 dark:border-white/15 md:h-40 md:w-40" />
                  <div className="absolute left-1/2 top-1/2 h-24 w-24 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/50 dark:border-white/20 md:h-28 md:w-28" />

                  <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
                    <div className="relative grid h-20 w-20 place-items-center overflow-hidden rounded-[26px] bg-gradient-to-br from-sky-400 via-sky-500 to-sky-700 text-2xl font-mono font-semibold text-white shadow-[0_18px_44px_-18px_hsl(199_94%_48%_/_0.75)] md:h-24 md:w-24">
                      {brand.logo_url ? (
                        <OptimizedImg
                          src={brand.logo_url}
                          alt=""
                          sizes="96px"
                          priority
                          decorative
                          className="object-cover"
                        />
                      ) : (
                        brand.logo_text || ">_"
                      )}
                    </div>
                  </div>

                  <span className="absolute left-[16%] top-[22%] h-2.5 w-2.5 rounded-full bg-sky-400 shadow-[0_0_0_4px_hsl(199_94%_48%_/_0.16)]" />
                  <span className="absolute right-[15%] top-[28%] h-2 w-2 rounded-full bg-accent-3 shadow-[0_0_0_3px_hsl(var(--accent-3)/0.14)]" />
                  <span className="absolute bottom-[18%] right-[24%] h-1.5 w-1.5 rounded-full bg-accent-2/80" />
                  <span className="absolute bottom-3 left-3 rounded-full border border-white/40 bg-white/55 px-2.5 py-1 font-mono text-[10px] tracking-[0.08em] text-foreground/70 dark:border-white/15 dark:bg-white/10">
                    {brand.short_name || "GDUECA"}
                  </span>
                </div>

                <div className="px-1 pb-1 pt-4 text-center">
                  <p className="text-base font-semibold tracking-tight">{brand.short_name || "GDUECA"}</p>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">
                    {pickI18n(brand.tagline, locale)}
                  </p>
                </div>

                {hero.stats.length > 0 && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {hero.stats.map((stat, i) => {
                      const value = stat.value ?? "";
                      const isNumeric = /^\d+$/.test(value.trim());
                      return (
                        <div
                          key={`${stat.label ?? ""}-${i}`}
                          className="rounded-2xl border border-white/35 bg-white/38 px-3.5 py-3 dark:border-white/10 dark:bg-white/6"
                        >
                          {isNumeric ? (
                            <CountUp
                              to={Number(value)}
                              from={stat.from_value ?? 0}
                              delay={0.3}
                              className="text-[24px] font-semibold leading-none tracking-[-0.03em] md:text-[28px]"
                            />
                          ) : (
                            <span className="text-[24px] font-semibold leading-none tracking-[-0.03em] tabular-nums md:text-[28px]">
                              {value}
                            </span>
                          )}
                          <span className="mt-1.5 block truncate text-[11px] text-muted-foreground">
                            {stat.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
