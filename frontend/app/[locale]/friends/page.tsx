import type { Metadata } from "next";
import ArrowUpRight from "@/assets/icons/navigation/arrow-up-right.svg";
import Mail from "@/assets/icons/status/mail.svg";
import { getDictionary } from "@/i18n/dictionary";
import { PageHeader } from "@/components/shared/PageHeader";
import { DirectionalTransition } from "@/components/shared/DirectionalTransition";
import type { FriendCategory } from "@/types/api";
import { listPublicFriends } from "@/lib/api/friends";
import { fetchSiteConfig, EMPTY_SITE_CONFIG } from "@/lib/api/site";
import { cn } from "@/lib/utils";

export const revalidate = 60;

/**
 * 友链页 - 校内部门 / 组织 + 技术社区 / 开源伙伴
 *
 * 友链数据只来自后端 /api/friends；申请邮箱来自 site_config.footer.email。
 * 前端不再保留本地清单，数据库是唯一数据源。
 */

const GROUPS: FriendCategory[] = ["campus", "community"];

/** 字块配色：按 accent 序号取，避免整页同一颜色 */
const ACCENT_CLASSES = [
  "from-signal/30 via-signal/10 to-transparent text-signal-text",
  "from-accent-2/30 via-accent-2/10 to-transparent text-violet-700 dark:text-violet-300",
  "from-sky-400/30 via-sky-400/10 to-transparent text-sky-600 dark:text-sky-400",
  "from-amber-400/30 via-amber-400/10 to-transparent text-amber-700 dark:text-amber-400",
  "from-rose-400/30 via-rose-400/10 to-transparent text-rose-700 dark:text-rose-400",
] as const;

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const dict = await getDictionary(locale);
  return { title: dict.friends.title, description: dict.friends.subtitle };
}

export default async function FriendsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const dict = await getDictionary(locale);
  const isChinese = locale.startsWith("zh");
  const site = await fetchSiteConfig().catch(() => EMPTY_SITE_CONFIG);
  const contactEmail = site.footer.email;

  // 后端是唯一数据源；接口失败时保留空列表与空状态，不回退到本地硬编码。
  let links: {
    category: FriendCategory;
    name: string;
    nameEn: string;
    description: string;
    descriptionEn: string;
    href: string;
    tag: string;
    accent: 0 | 1 | 2 | 3 | 4;
  }[] = [];
  try {
    const res = await listPublicFriends();
    links = res.items.map((item) => ({
      category: item.category,
      name: item.name_zh,
      nameEn: item.name_en,
      description: item.description_zh,
      descriptionEn: item.description_en,
      href: item.url,
      tag: item.tag,
      accent: (item.accent as 0 | 1 | 2 | 3 | 4) ?? 0,
    }));
  } catch {
    // 后端未启动 / 网络失败：展示空状态，由管理员恢复数据后自动出现
  }

  const applyHref = contactEmail
    ? `mailto:${contactEmail}?subject=${encodeURIComponent("友链申请 / Friend link request")}`
    : "";
  const brandLabel = site.brand.short_name || "GDUECA";

  return (
    <DirectionalTransition>
      <PageHeader title={dict.friends.title} subtitle={dict.friends.subtitle}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="glass-chip gap-1.5">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-signal" />
            {links.length} {dict.friends.countUnit}
          </span>
          {links.length > 0 && GROUPS.map((group) => (
            <span key={group} className="glass-chip">
              {dict.friends.groups[group]}
            </span>
          ))}
        </div>
      </PageHeader>

      <div className="page-shell page-section">
        {/* 说明 + 申请入口：按 HIG 的可读性重排
            - 正文限制在约 64 字符行宽，15–16px / 1.75 行高
            - 约定从两列改为单列编号列表，避免中文在窄列里频繁折行
            - 申请入口收进独立侧栏，触控按钮保持 44px 高度 */}
        <section className="glass-panel glass-panel-strong overflow-hidden">
          <div className="grid lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="p-6 md:p-9">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                {brandLabel} / LINKS
              </p>
              <h2 className="mt-4 text-[28px] font-semibold leading-[1.14] tracking-tight md:text-[34px]">
                {dict.friends.introTitle}
              </h2>
              <p className="mt-4 max-w-[64ch] text-[15px] leading-7 text-muted-foreground md:text-base md:leading-8">
                {dict.friends.intro}
              </p>

              <div className="mt-7 border-t border-border/50 pt-6">
                <h3 className="text-[13px] font-semibold tracking-[0.06em] text-muted-foreground">
                  {dict.friends.criteriaTitle}
                </h3>
                <ul className="mt-4 space-y-3.5">
                  {dict.friends.rules.map((rule: string, index: number) => (
                    <li key={rule} className="flex items-start gap-3.5">
                      <span
                        aria-hidden="true"
                        className="mt-0.5 shrink-0 font-mono text-[11px] leading-6 text-muted-foreground/80"
                      >
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="max-w-[60ch] text-sm leading-6 text-foreground md:text-[15px] md:leading-7">
                        {rule}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <aside className="border-t border-border/50 p-6 md:p-8 lg:border-l lg:border-t-0">
              <div className="flex h-full flex-col justify-center">
                <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                  {brandLabel} / APPLY
                </p>
                <h3 className="mt-3 text-xl font-semibold tracking-tight">
                  {dict.friends.applyTitle}
                </h3>
                <p className="mt-3 text-sm leading-6 text-muted-foreground md:text-[15px] md:leading-7">
                  {dict.friends.applyDesc}
                </p>
                {applyHref ? (
                  <a
                    href={applyHref}
                    className="mt-5 inline-flex h-11 w-full select-none items-center justify-center gap-2 rounded-full bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 px-5 text-sm font-medium text-white shadow-[0_12px_28px_-16px_hsl(199_94%_48%_/_0.6)] transition-transform duration-200 [-webkit-touch-callout:none] hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Mail className="h-4 w-4" aria-hidden="true" />
                    {dict.friends.applyCta}
                  </a>
                ) : null}
                {contactEmail && (
                  <p className="mt-3 break-all font-mono text-xs leading-5 text-muted-foreground">
                    {contactEmail}
                  </p>
                )}
              </div>
            </aside>
          </div>
        </section>

        {/* 分组列表 */}
        {links.length === 0 && (
          <div className="glass-panel mt-10 rounded-3xl px-6 py-12 text-center text-sm text-muted-foreground">
            {dict.friends.empty}
          </div>
        )}
        {GROUPS.map((group, groupIndex) => {
          const items = links.filter((link) => link.category === group);
          if (items.length === 0) return null;

          return (
            <section key={group} className={cn("mt-10 md:mt-14")} aria-labelledby={`friends-${group}`}>
              <div className="mb-5 flex flex-row items-end justify-between gap-4 md:mb-7">
                <div className="flex flex-col gap-1">
                  <p className="font-mono text-[11px] tracking-[0.16em] text-muted-foreground">
                    0{groupIndex + 1} / {String(items.length).padStart(2, "0")}
                  </p>
                  <h2 id={`friends-${group}`} className="section-title">
                    {dict.friends.groups[group]}
                  </h2>
                </div>
                <span className="hidden max-w-[16rem] text-right text-sm text-muted-foreground sm:block">
                  {dict.friends.groupHint[group]}
                </span>
              </div>

              <ul className="grid gap-3 sm:grid-cols-2 md:gap-4 lg:grid-cols-3">
                {items.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="glass-panel card-interactive group relative flex h-full flex-col overflow-hidden p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-border/50 bg-gradient-to-br text-[19px] font-semibold",
                            ACCENT_CLASSES[link.accent]
                          )}
                        >
                          {isChinese ? link.name.slice(0, 1) : link.nameEn.slice(0, 1)}
                        </span>
                        <span className="glass-chip py-0.5 text-[11px]">{link.tag}</span>
                      </div>

                      <h3 className="mt-4 text-[17px] font-semibold leading-snug tracking-tight">
                        {isChinese ? link.name : link.nameEn}
                      </h3>
                      <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                        {isChinese ? link.description : link.descriptionEn}
                      </p>

                      <div className="mt-auto flex items-end justify-between gap-3 border-t border-border/50 pt-4">
                        <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
                          {hostOf(link.href)}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium">
                          {dict.friends.visit}
                          <ArrowUpRight
                            aria-hidden="true"
                            className="h-3.5 w-3.5 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                          />
                        </span>
                      </div>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}

        <p className="mt-10 text-center text-xs leading-relaxed text-muted-foreground">
          {dict.friends.note}
        </p>
      </div>
    </DirectionalTransition>
  );
}
