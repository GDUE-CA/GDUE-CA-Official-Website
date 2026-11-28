import { getDictionary } from "@/i18n/dictionary";
import { fetchClubEvents } from "@/lib/api/activities";
import { listPublicActivityCategories } from "@/lib/api/activity-categories";
import { PageHeader } from "@/components/shared/PageHeader";
import { DirectionalTransition } from "@/components/shared/DirectionalTransition";
import { EventsChart } from "@/components/events/EventsChart";
import { EventsList } from "@/components/events/EventsList";

/**
 * 活动页面 - 标题区（含场次 / 人次摘要）、类型筛选 + 表格式活动列表、参与人数统计图
 *
 * 数据源：活动 CMS（/api/activities?status_filter=archive），ISR 60s；
 * 展示组件（EventsList/EventsChart）与交互逻辑不变。后端不可用时降级为空列表。
 */
export const revalidate = 60;

export default async function EventsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const dict = await getDictionary(locale);
  // 分类标签完全由后台维护；接口失败或无配置时，前台只显示「全部活动」
  const [events, categoryResult] = await Promise.all([
    fetchClubEvents(locale).catch(() => []),
    listPublicActivityCategories().catch(() => ({ total: 0, items: [] })),
  ]);
  const total = events.reduce((sum, e) => sum + e.participants, 0);

  return (
    <DirectionalTransition>
      <PageHeader
        title={dict.events.title}
        subtitle={dict.events.subtitle}
        transitionName="page-title-events"
      >
        <p className="flex flex-wrap items-center gap-x-6 gap-y-2 font-mono text-[13px] md:text-sm">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-signal" />
            {events.length} {dict.events.countUnit}
          </span>
          <span className="text-muted-foreground">
            {[dict.events.totalPrefix, total.toLocaleString("en-us"), dict.events.totalSuffix]
              .filter(Boolean)
              .join(" ")}
          </span>
        </p>
      </PageHeader>

      <EventsList events={events} categories={categoryResult.items} />

      {/* 参与人数统计图 */}
      <section
        aria-labelledby="events-chart-title"
        className="page-shell page-section"
      >
        <div className="section-head">
          <h2 id="events-chart-title" className="section-title">
            {dict.events.chartTitle}
          </h2>
          <p className="section-sub">{dict.events.chartSubtitle}</p>
        </div>
        <div className="glass-panel p-4 md:p-6">
          <EventsChart events={events} />
        </div>
      </section>
    </DirectionalTransition>
  );
}
