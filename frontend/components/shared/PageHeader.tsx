"use client";

/**
 * PageHeader - 栏目页顶部标题区（Aurora Glass）
 * 面包屑（首页 / 当前页）+ 左对齐大标题 + 副标题 + 可选摘要行（children）
 * 传入 transitionName 时，标题与来源页（如首页快速导航卡片）同名元素做共享过渡
 */
import { ViewTransition } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { useI18n } from "@/i18n/provider";
import { useSiteConfig } from "@/components/shared/SiteConfigProvider";

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  /** 共享元素过渡名称，需与来源页对应元素一致且全局唯一 */
  transitionName?: string;
  /** 标题下方的摘要行（如统计数据） */
  children?: React.ReactNode;
}

export function PageHeader({ title, subtitle, transitionName, children }: PageHeaderProps) {
  const { locale, t } = useI18n();
  const { brand } = useSiteConfig();

  const heading = (
    <h1 className="display-title max-w-[16ch] text-balance">{title}</h1>
  );

  return (
    <header className="relative">
      <div className="page-shell pb-0 pt-4 md:pt-6">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          className="glass-panel relative overflow-hidden rounded-[28px] px-5 py-7 md:px-9 md:py-10"
        >
          <span
            aria-hidden="true"
            className="palette-rule pointer-events-none absolute inset-x-8 top-0 md:inset-x-12"
          />
          {/* 装饰：sky 主光 + Kirameku 紫 / Ryu 青的低剂量环境光，不承载信息 */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 -top-20 h-60 w-60 rounded-full bg-sky-400/22 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 left-1/3 h-52 w-52 rounded-full bg-accent-2/12 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -left-20 top-1/3 h-44 w-44 rounded-full bg-accent-3/12 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-5 top-4 rounded-full border border-white/40 bg-white/40 px-2.5 py-1 font-mono text-[10px] tracking-[0.12em] text-muted-foreground/70 backdrop-blur-md dark:border-white/10 dark:bg-white/6 md:right-7 md:top-6"
          >
            {brand.short_name || "GDUECA"}
          </span>

          <div className="relative flex flex-col">
            <nav aria-label="Breadcrumb">
              <ol className="glass-chip w-fit gap-2 font-mono text-[11px] md:text-xs">
                <li>
                  <Link
                    href={`/${locale}`}
                    transitionTypes={["nav-back"]}
                    className="transition-colors hover:text-foreground"
                  >
                    {t("nav.home")}
                  </Link>
                </li>
                <li aria-hidden="true" className="text-muted-foreground/50">
                  /
                </li>
                <li aria-current="page" className="max-w-[12rem] truncate text-foreground">
                  {title}
                </li>
              </ol>
            </nav>
            <div className="mt-6 md:mt-8">
              {transitionName ? (
                <ViewTransition name={transitionName} share="text-morph" default="none">
                  {heading}
                </ViewTransition>
              ) : (
                heading
              )}
            </div>
            {subtitle && (
              <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted-foreground md:mt-5 md:text-lg">
                {subtitle}
              </p>
            )}
            {children && <div className="mt-6 md:mt-7">{children}</div>}
          </div>
        </motion.div>
      </div>
    </header>
  );
}
