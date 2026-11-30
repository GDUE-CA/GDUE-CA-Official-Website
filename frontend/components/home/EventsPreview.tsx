"use client";

/**
 * EventsPreview - 首页「近期活动」区块（便当格）
 * 标题行 + 「查看全部」；最新一场为大卡片（带节点线条插图），其余三场为紧凑卡片
 * 所有卡片均可点击，前进滑入活动页
 */
import Link from "next/link";
import { motion } from "framer-motion";
import ArrowRight from "@/assets/icons/navigation/arrow-right.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import type { ActivityCategory, ClubEvent } from "@/types/api";

interface EventsPreviewProps {
  events: ClubEvent[];
  categories?: ActivityCategory[];
}

/**
 * 取本地化的活动字段：先查 i18n 字典，查不到回退到 markdown 原文。
 * 字典中的活动翻译位于 home.events.items.{slug}.{title|description}，
 * 由各语言 messages/*.json 维护，与 markdown frontmatter 一一对应。
 */
function localizedEventField(
  t: (key: string) => string,
  slug: string,
  field: "title" | "description",
  fallback: string
): string {
  const key = `home.events.items.${slug}.${field}`;
  const translated = t(key);
  // i18n 查不到键时 lookup 会返回 key 本身，此时回退到 markdown 内容
  return translated === key ? fallback : translated;
}

/** 活动分类标签：完全来自后台配置，未登记时回退原始 slug。 */
function typeLabel(categories: ActivityCategory[], locale: string, type: string) {
  const category = categories.find((item) => item.slug === type);
  if (!category) return type;
  return locale.startsWith("zh") ? category.name_zh : category.name_en;
}

const cardClass =
  "glass-panel card-interactive flex h-full flex-col justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/**
 * 节点线条插图：主线 + 分支 + 合并点（强调色）；Git 主题活动附带分支名标注
 * @ICON-LOCAL 仅本组件私有装饰插图（非 UI 图标，特殊 viewBox 0 0 560 110），不抽全局 assets/icons
 */
function CommitGraph({ labelled }: { labelled: boolean }) {
  return (
    <svg viewBox="0 0 560 110" fill="none" aria-hidden="true" className="h-20 md:h-[110px] w-full">
      <path d="M10 76H550" className="stroke-border" strokeWidth="2" />
      <path d="M130 76C170 76 170 32 210 32H400C440 32 440 76 480 76" className="stroke-border" strokeWidth="2" />
      {[
        [50, 76],
        [130, 76],
        [250, 32],
        [320, 32],
        [390, 32],
      ].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="6" className="fill-card stroke-muted-foreground" strokeWidth="2" />
      ))}
      <circle cx="480" cy="76" r="8" className="fill-signal" />
      <circle cx="480" cy="76" r="14" className="stroke-signal" strokeOpacity="0.35" strokeWidth="2" />
      {labelled && (
        <g className="fill-muted-foreground font-mono" fontSize="11">
          <text x="10" y="100">main</text>
          <text x="210" y="18">feature/first-pr</text>
          <text x="500" y="100">merge</text>
        </g>
      )}
    </svg>
  );
}

export function EventsPreview({ events, categories = [] }: EventsPreviewProps) {
  const { locale, t } = useI18n();

  if (events.length === 0) return null;

  const eventsHref = `/${locale}/events`;
  const [featured, ...rest] = events;

  return (
    <section
      aria-labelledby="events-preview-title"
      className="page-shell page-section"
    >
      <div className="mb-5 flex flex-row items-end justify-between gap-4 md:mb-7">
        <div className="flex flex-col gap-1.5">
          <h2 id="events-preview-title" className="section-title">
            {t("home.events.title")}
          </h2>
          <p className="section-sub">{t("home.events.subtitle")}</p>
        </div>
        <Button asChild variant="outline" className="hidden shrink-0 sm:inline-flex">
          <Link href={eventsHref} transitionTypes={["nav-forward"]}>
            {t("common.viewAll")}
            <ArrowRight />
          </Link>
        </Button>
      </div>

      <div className="grid gap-3 md:gap-4 lg:grid-cols-12 lg:h-[384px]">
        {/* 最新一场：大卡片 */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.35 }}
          className="lg:col-span-7"
        >
          <Link
            href={eventsHref}
            transitionTypes={["nav-forward"]}
            className={`${cardClass} gap-5 p-5 md:p-7`}
          >
            <div className="flex items-center justify-between gap-3">
              <time dateTime={featured.date} className="font-mono text-xs tracking-wide text-muted-foreground md:text-[13px]">
                {featured.date}
              </time>
              <span className="glass-chip">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-signal" />
                {typeLabel(categories, locale, featured.type)}
              </span>
            </div>
            <div className="relative overflow-hidden rounded-2xl border border-border/50 bg-[radial-gradient(130%_120%_at_15%_0%,hsl(var(--signal)/0.10),transparent_55%),radial-gradient(120%_120%_at_90%_100%,hsl(var(--accent-2)/0.12),transparent_60%)] px-4 py-3">
              <span className="absolute right-4 top-3 font-mono text-[10px] tracking-[0.16em] text-muted-foreground/70">
                FEATURED / 01
              </span>
              <CommitGraph labelled={featured.slug === "git-workshop"} />
            </div>
            <div className="flex flex-col gap-2.5">
              <h3 className="ui-select-none text-2xl leading-tight tracking-[-0.02em] md:text-[30px]">
                {localizedEventField(t, featured.slug, "title", featured.title)}
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground line-clamp-2 md:text-[15px]">
                {localizedEventField(t, featured.slug, "description", featured.description)}
              </p>
            </div>
            <div className="flex items-center justify-between border-t border-border/50 pt-4">
              <span className="font-mono text-xs text-muted-foreground md:text-[13px]">
                {featured.participants} {t("common.peopleJoined")}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 px-3 py-1.5 text-xs font-medium text-white">
                {t("common.viewDetails")}
                <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </div>
          </Link>
        </motion.div>

        {/* 其余活动：紧凑卡片 */}
        <div className="flex flex-col gap-3 md:gap-4 lg:col-span-5">
          {rest.map((event, i) => (
            <motion.div
              key={event.slug}
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.35, delay: (i + 1) * 0.06 }}
              className="lg:flex-1"
            >
              <Link
                href={eventsHref}
                transitionTypes={["nav-forward"]}
                className={`${cardClass} gap-2.5 px-5 py-4 md:px-6`}
              >
                <div className="flex items-center justify-between">
                  <time dateTime={event.date} className="font-mono text-xs text-muted-foreground">
                    {event.date}
                  </time>
                  <span className="glass-chip py-0.5 text-[11px]">
                    {typeLabel(categories, locale, event.type)}
                  </span>
                </div>
                <h3 className="ui-select-none text-[17px] md:text-lg font-semibold tracking-[-0.01em] truncate">
                  {localizedEventField(t, event.slug, "title", event.title)}
                </h3>
                <span className="font-mono text-xs text-muted-foreground">
                  {event.participants} {t("common.peopleJoined")}
                </span>
              </Link>
            </motion.div>
          ))}
        </div>
      </div>

      {/* 手机端：查看全部放在列表下方 */}
      <Button asChild variant="outline" size="lg" className="mt-5 w-full sm:hidden">
        <Link href={eventsHref} transitionTypes={["nav-forward"]}>
          {t("common.viewAll")}
          <ArrowRight />
        </Link>
      </Button>
    </section>
  );
}
