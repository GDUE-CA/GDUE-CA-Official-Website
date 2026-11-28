import type { Metadata } from "next";
import Link from "next/link";
import FileText from "@/assets/icons/status/megaphone.svg";
import { getDictionary } from "@/i18n/dictionary";
import { listPublicAnnouncements } from "@/lib/api/announcements";
import { markdownExcerpt } from "@/lib/utils";
import { PageHeader } from "@/components/shared/PageHeader";
import { DirectionalTransition } from "@/components/shared/DirectionalTransition";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";

/**
 * 公告列表页 - 数据源：公告 CMS（category=home，仅生效中 + 已发布），ISR 60s；
 * 后端不可用/为空时展示空态。点击条目跳转公告详情页。
 */
export const revalidate = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const dict = await getDictionary(locale);
  return { title: dict.announcements.title, description: dict.announcements.subtitle };
}

export default async function AnnouncementsListPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const dict = await getDictionary(locale);
  // lang=locale：后端按显示语言自动翻译公告标题/内容（失败回退原文）
  const items = await listPublicAnnouncements("home", locale).catch(() => []);

  return (
    <DirectionalTransition>
      <PageHeader
        title={dict.announcements.title}
        subtitle={dict.announcements.subtitle}
        transitionName="page-title-announcements"
      >
        <p className="flex items-center gap-2 font-mono text-[13px] md:text-sm">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-signal" />
          {items.length} {dict.announcements.countUnit}
        </p>
      </PageHeader>

      <section className="page-shell page-section">
        {items.length === 0 ? (
          <div className="glass-soft flex flex-col items-center gap-3 rounded-2xl py-16 text-center text-muted-foreground">
            <FileText className="h-10 w-10 opacity-40" aria-hidden="true" />
            <p className="text-sm">{dict.announcements.empty}</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {items.map((a, i) => (
              <li key={a.id}>
                <Link
                  href={`/${locale}/announcements/${a.id}`}
                  className="glass-panel card-interactive group flex items-start gap-4 p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:gap-6 md:p-6"
                >
                  <span className="hidden w-8 shrink-0 pt-1 font-mono text-xs text-muted-foreground sm:block">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div className="min-w-0 flex-1">
                    <time className="font-mono text-xs text-muted-foreground">
                      <FormattedUserActionTime utcIso={a.start_at ?? a.created_at} />
                    </time>
                    <h2 className="mt-2 text-lg font-semibold leading-snug tracking-[-0.01em] transition-colors group-hover:text-signal-text md:text-xl">
                      {a.title}
                    </h2>
                    {markdownExcerpt(a.content) && (
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground line-clamp-2">
                        {markdownExcerpt(a.content)}
                      </p>
                    )}
                  </div>
                  <span className="hidden pt-1 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5 md:block">
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </DirectionalTransition>
  );
}
