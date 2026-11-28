"use client";

/**
 * /admin/dashboard 仪表盘首页（Graph-first 版）
 *
 * 参照 Casdoor / AxisNow 的数据看板骨架，减少「一格一格卡片」：
 * 1) 主面板：报名 / 未处理 Bug / 独立 IP 三个大数 + 迷你走势图 + 环比，
 *    下方一条「报名状态构成」环形图（含图例）
 * 2) 趋势面板：近 7 / 30 / 90 天报名、反馈、后台操作三条折线
 * 3) 动态面板：最新报名 / 最新反馈两列，用分隔线而非两张卡
 * 4) 访问来源面板：IP 聚合表 + 「来源地区构成」环形图
 *
 * 数据只走聚合接口（overview / access / trends），列表各取 5 条，首屏不拉全量。
 */
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";
import {
  Area,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useI18n } from "@/i18n/provider";
import { useLocalizedPath } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";
import { Button } from "@/components/ui/button";
import ClipboardList from "@/assets/icons/action/clipboard-list.svg";
import Bug from "@/assets/icons/status/bug.svg";
import Globe from "@/assets/icons/navigation/globe.svg";
import ArrowRight from "@/assets/icons/navigation/arrow-right.svg";
import RefreshCw from "@/assets/icons/action/refresh-cw.svg";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import { listRegistrations } from "@/lib/api/register";
import { listBugReports } from "@/lib/api/bugReport";
import { fetchAccessStats, fetchOverview, fetchTrends } from "@/lib/api/adminStats";
import { adminGetActivityLiveStats } from "@/lib/api/stats";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import { CountryFlag, qqwryPlace } from "@/components/admin/stats/CountryFlag";
import type {
  Registration,
  BugReport,
  AccessStats,
  AdminOverview,
  IpSourceStat,
  ActivityLiveStatRow,
  TrendsStats,
} from "@/types/api";

/** 图表 tooltip 统一样式（与 EventsChart 保持一致） */
const TOOLTIP_STYLE = {
  backgroundColor: "hsl(var(--popover))",
  border: "1px solid hsl(var(--border))",
  borderRadius: "10px",
  fontSize: "12px",
  color: "hsl(var(--popover-foreground))",
} as const;

/** 报名 / 反馈状态徽章 */
const STATUS_CLASS: Record<string, string> = {
  pending: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  approved: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  rejected: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
  checked_in: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  open: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  resolved: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
};

/** 报名状态环形配色：待审（琥珀）/ 通过（sky）/ 拒绝（玫红） */
const DONUT_COLORS: Record<string, string> = {
  pending: "hsl(38 92% 50%)",
  approved: "hsl(199 89% 48%)",
  rejected: "hsl(350 84% 55%)",
};

/** 来源地区配色：公网 / 校园内网 / 本机 / 未知 */
const REGION_COLORS: Record<string, string> = {
  public: "hsl(199 89% 48%)",
  internal: "hsl(262 83% 62%)",
  loopback: "hsl(215 20% 55%)",
  invalid: "hsl(38 92% 50%)",
};

const RANGE_OPTIONS = [7, 30, 90] as const;

/** 求和（缺失数据按 0） */
function sum(values: number[] | undefined): number {
  return values?.reduce((acc, v) => acc + v, 0) ?? 0;
}

/** 环比：本区间 vs 前一等长区间；无前值返回 null，前值为 0 时返回 Infinity 语义（前端显示「新」） */
function deltaOf(all: number[] | undefined, windowSize: number): number | null {
  if (!all || all.length < windowSize * 2) return null;
  const current = sum(all.slice(-windowSize));
  const prev = sum(all.slice(-windowSize * 2, -windowSize));
  if (prev === 0) return current === 0 ? 0 : null;
  return ((current - prev) / prev) * 100;
}

/** 迷你走势图：纯 SVG，避免为小图引入一层 recharts 容器 */
function Sparkline({
  values,
  stroke,
  className,
}: {
  values: number[];
  stroke: string;
  className?: string;
}) {
  const clipId = useId();
  const data = values.length > 1 ? values : [0, 0];
  const w = 160;
  const h = 44;
  const max = Math.max(...data, 1);
  const step = w / Math.max(data.length - 1, 1);
  const points = data.map((v, i) => {
    const x = i * step;
    const y = h - 3 - (v / max) * (h - 9);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={cn("block h-11 w-full", className)}
      aria-hidden
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width={w} height={h} rx="6" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <polygon
          points={`0,${h} ${points.join(" ")} ${w},${h}`}
          fill={stroke}
          fillOpacity={0.14}
        />
        <polyline
          points={points.join(" ")}
          fill="none"
          stroke={stroke}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <line x1="0" y1={h - 1} x2={w} y2={h - 1} stroke={stroke} strokeOpacity={0.25} />
    </svg>
  );
}

/** 环比文字：↑/↓ + 百分比；持平给灰色 — */
function DeltaText({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  const flat = Math.abs(value) < 0.05;
  const up = value > 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-[11px] tabular-nums",
        flat ? "text-muted-foreground" : up ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
      )}
    >
      <span aria-hidden>{flat ? "—" : up ? "↑" : "↓"}</span>
      {flat ? null : `${Math.abs(value).toFixed(1)}%`}
      <span className="text-muted-foreground">{label}</span>
    </span>
  );
}

/** 主面板单个指标：大数 + 环比 + 迷你走势 */
function MetricBlock({
  label,
  value,
  footnote,
  spark,
  color,
  delta,
  deltaLabel,
  className,
  icon: Icon,
}: {
  label: string;
  value: number;
  footnote: string;
  spark: number[];
  color: string;
  delta: number | null;
  deltaLabel: string;
  className?: string;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className={cn("px-5 py-5", className)}>
      <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="text-[34px] font-semibold leading-none tracking-tight tabular-nums">{value}</span>
        <DeltaText value={delta} label={deltaLabel} />
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">{footnote}</p>
      <div className="mt-3">
        <Sparkline values={spark} stroke={color} />
      </div>
    </div>
  );
}

export default function AdminDashboardPage() {
  const { t, locale } = useI18n();
  const lp = useLocalizedPath();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [bugs, setBugs] = useState<BugReport[]>([]);
  const [access, setAccess] = useState<AccessStats | null>(null);
  const [liveStats, setLiveStats] = useState<ActivityLiveStatRow[]>([]);
  const [trends, setTrends] = useState<TrendsStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [range, setRange] = useState<(typeof RANGE_OPTIONS)[number]>(30);

  const load = useCallback(async (mode: "initial" | "refresh" = "initial") => {
    if (mode === "refresh") setRefreshing(true);
    else setLoading(true);
    // 任一子接口失败（无权限 / 模块未启用）都降级为空数据，不阻塞仪表盘其余区块
    const [o, r, b, st, lv, tr] = await Promise.all([
      fetchOverview().catch(() => null),
      listRegistrations({ per_page: 5 }).catch(() => [] as Registration[]),
      listBugReports({ per_page: 5 }).catch(() => [] as BugReport[]),
      fetchAccessStats().catch(() => null),
      adminGetActivityLiveStats().catch(() => [] as ActivityLiveStatRow[]),
      fetchTrends(90).catch(() => null),
    ]);
    setOverview(o);
    setRegistrations(r);
    setBugs(b);
    setAccess(st);
    setLiveStats(lv);
    setTrends(tr);
    setUpdatedAt(new Date());
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pending = overview?.registrations_pending ?? 0;
  const openBugs = overview?.bugs_open ?? 0;

  /** 按当前区间切片（一次取 90 天，切换不重复请求） */
  const windowData = useMemo(() => {
    if (!trends) {
      return { dates: [] as string[], registrations: [] as number[], bugs: [] as number[], audit: [] as number[] };
    }
    const n = Math.min(range, trends.days);
    return {
      dates: trends.dates.slice(-n),
      registrations: trends.registrations.slice(-n),
      bugs: trends.bugs.slice(-n),
      audit: trends.audit_events.slice(-n),
    };
  }, [trends, range]);

  const chartData = useMemo(
    () =>
      windowData.dates.map((date, i) => ({
        date,
        registrations: windowData.registrations[i] ?? 0,
        bugs: windowData.bugs[i] ?? 0,
        audit: windowData.audit[i] ?? 0,
      })),
    [windowData]
  );

  /** 报名状态构成：各活动实时计数汇总（待审 / 通过 / 拒绝） */
  const statusCounts = liveStats.reduce(
    (acc, a) => ({
      pending: acc.pending + a.pending,
      approved: acc.approved + a.approved,
      rejected: acc.rejected + a.rejected,
    }),
    { pending: 0, approved: 0, rejected: 0 }
  );

  /** 来源地区构成：Top IP 按 region 归类（计算量极小，不必 memo） */
  const regionData = access
    ? (["public", "internal", "loopback", "invalid"] as const)
        .map((key) => ({
          key,
          name: regionLabel(key),
          value: access.top_ips.reduce((acc, s) => acc + (s.region === key ? s.total : 0), 0),
          color: REGION_COLORS[key],
        }))
        .filter((r) => r.value > 0)
    : [];

  const regionTotal = regionData.reduce((acc, r) => acc + r.value, 0);

  const statusData = (["pending", "approved", "rejected"] as const)
    .filter((key) => statusCounts[key] > 0)
    .map((key) => ({
      key,
      name: regStatusLabel(key),
      value: statusCounts[key],
      color: DONUT_COLORS[key],
    }));
  const statusTotal = statusData.reduce((acc, s) => acc + s.value, 0);
  /** 图例始终展示三类（无数据时显示 0），避免空面板留一大块空白 */
  const statusLegend = (["pending", "approved", "rejected"] as const).map((key) => ({
    key,
    name: regStatusLabel(key),
    value: statusCounts[key],
    color: DONUT_COLORS[key],
  }));

  function regStatusLabel(status: string): string {
    const key = `admin.registrations.statuses.${status}`;
    const label = t(key);
    return label === key ? status : label;
  }

  function bugStatusLabel(resolved: boolean): string {
    return t(resolved ? "admin.bugs.statuses.resolved" : "admin.bugs.statuses.open");
  }

  /** IP 地区分类 → 本地化标签 */
  function regionLabel(region: string): string {
    switch (region) {
      case "loopback":
        return t("admin.dashboard.accessRegionLoopback");
      case "internal":
        return t("admin.dashboard.accessRegionInternal");
      case "public":
        return t("admin.dashboard.accessRegionPublic");
      default:
        return t("admin.dashboard.accessRegionInvalid");
    }
  }

  /** IP 地区分类 → 徽章配色 */
  function regionBadgeClass(region: string): string {
    switch (region) {
      case "internal":
        return "bg-blue-500/10 text-blue-600 dark:text-blue-400";
      case "loopback":
        return "bg-muted text-muted-foreground";
      case "public":
        return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400";
      default:
        return "bg-amber-500/10 text-amber-600 dark:text-amber-400";
    }
  }

  /** 可读属地：zh 系优先纯真库省市，其次 location_zh；其余用 location_en */
  function locationLabel(s: IpSourceStat): string {
    if (locale.startsWith("zh") && s.qqwry) return qqwryPlace(s.qqwry);
    const raw = locale.startsWith("zh") ? s.location_zh : s.location_en;
    if (!raw) return t("admin.dashboard.accessRegionInvalid");
    if (raw === "local") return t("comments.locLocal");
    if (raw === "intranet") return t("comments.locIntranet");
    return raw;
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <AdminPageHeader
          title={t("admin.dashboard.overview")}
          description={t("admin.dashboard.subtitle")}
        />
        <div className="flex items-center justify-center py-24 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      </div>
    );
  }

  const deltaLabel = t("admin.dashboard.deltaVsPrev");
  const maxIpTotal = Math.max(...(access?.top_ips.map((s) => s.total) ?? [0]), 1);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        title={t("admin.dashboard.overview")}
        description={t("admin.dashboard.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            {updatedAt ? (
              <span className="hidden text-[11px] text-muted-foreground sm:inline">
                {t("admin.dashboard.updatedAt")} {updatedAt.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}
              </span>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => load("refresh")} disabled={refreshing}>
              <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
              {t("common.refresh")}
            </Button>
          </div>
        }
      />

      {/* 主面板：三个大数 + 迷你走势，下方报名状态环形（同一块面板，不再拆成一格一格） */}
      <section className="glass-panel overflow-hidden">
        <div className="grid divide-y divide-border/45 md:grid-cols-3 md:divide-x md:divide-y-0">
          <MetricBlock
            label={t("admin.dashboard.statsRegistrations")}
            value={overview?.registrations_total ?? 0}
            footnote={`${t("admin.dashboard.metricWindow", { days: range })} +${sum(windowData.registrations)} · ${
              t("admin.registrations.statuses.pending")
            } ${pending}`}
            spark={windowData.registrations}
            color="hsl(var(--chart-1))"
            delta={deltaOf(trends?.registrations, range)}
            deltaLabel={deltaLabel}
            icon={ClipboardList}
          />
          <MetricBlock
            label={t("admin.dashboard.statsBugs")}
            value={openBugs}
            footnote={`${t("admin.dashboard.metricWindow", { days: range })} +${sum(windowData.bugs)}`}
            spark={windowData.bugs}
            color="hsl(350 84% 55%)"
            delta={deltaOf(trends?.bugs, range)}
            deltaLabel={deltaLabel}
            icon={Bug}
          />
          <MetricBlock
            label={t("admin.dashboard.accessUniqueIps")}
            value={access?.unique_ips ?? 0}
            footnote={`${t("admin.dashboard.metricWindow", { days: range })} ${sum(windowData.audit)} ${t(
              "admin.dashboard.accessEvents"
            )}`}
            spark={windowData.audit}
            color="hsl(262 83% 62%)"
            delta={deltaOf(trends?.audit_events, range)}
            deltaLabel={deltaLabel}
            icon={Globe}
          />
        </div>

        <div className="flex flex-col gap-4 border-t border-border/45 px-5 py-4 sm:flex-row sm:items-center sm:gap-8">
          <div className="flex items-center gap-4">
            <div className="relative h-[104px] w-[104px] shrink-0">
              {statusTotal === 0 ? (
                <div className="grid h-full w-full place-items-center rounded-full border border-dashed border-border/60 text-[11px] text-muted-foreground">
                  {t("admin.dashboard.chartEmpty")}
                </div>
              ) : (
                <>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={statusData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={36}
                        outerRadius={50}
                        paddingAngle={2}
                        strokeWidth={0}
                      >
                        {statusData.map((s) => (
                          <Cell key={s.key} fill={s.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        formatter={(value, name) => [
                          `${Number(value)} · ${Math.round((Number(value) / statusTotal) * 100)}%`,
                          name,
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-[18px] font-semibold leading-none tabular-nums">{statusTotal}</span>
                    <span className="mt-1 text-[10px] text-muted-foreground">
                      {t("admin.dashboard.statsRegistrations")}
                    </span>
                  </div>
                </>
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-[13px] font-semibold tracking-tight">{t("admin.dashboard.chartStatusTitle")}</h2>
            </div>
          </div>

          <div className="grid flex-1 grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-3">
            {statusLegend.map((s) => (
              <div key={s.key} className="flex items-center gap-2 text-[12px]">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.name}</span>
                <span className="font-semibold tabular-nums">{s.value}</span>
                <span className="w-9 text-right text-[11px] text-muted-foreground tabular-nums">
                  {statusTotal > 0 ? `${Math.round((s.value / statusTotal) * 100)}%` : "0%"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 趋势面板：一条大折线图代替「条形 + 环形」两张卡 */}
      <section className="glass-panel overflow-hidden">
        <div className="flex flex-col gap-3 px-5 pb-2 pt-5 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-[15px] font-semibold tracking-tight">{t("admin.dashboard.trendTitle")}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-sky-500" />
                {t("admin.dashboard.seriesRegistrations")}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                {t("admin.dashboard.seriesBugs")}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-violet-500" />
                {t("admin.dashboard.seriesAudit")}
              </span>
            </div>
          </div>
          <div
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted/60 p-0.5"
            role="tablist"
            aria-label={t("admin.dashboard.trendTitle")}
          >
            {RANGE_OPTIONS.map((d) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={range === d}
                onClick={() => setRange(d)}
                className={cn(
                  "rounded-full px-3 py-1.5 text-[12px] font-medium transition-colors",
                  range === d ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {t("admin.dashboard.metricWindow", { days: d })}
              </button>
            ))}
          </div>
        </div>

        <div className="h-[250px] w-full px-2 pb-4 pt-2">
          {chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
              {t("admin.dashboard.chartEmpty")}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 8, right: 14, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="registrationsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="hsl(199 89% 48%)" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="hsl(199 89% 48%)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeWidth={1} />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={28}
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  tickFormatter={(v: string) => v.slice(5)}
                />
                <YAxis
                  allowDecimals={false}
                  width={28}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 600 }}
                  itemStyle={{ color: "hsl(var(--muted-foreground))" }}
                  formatter={(value, name) => [Number(value), name]}
                />
                <Area
                  type="monotone"
                  dataKey="registrations"
                  name={t("admin.dashboard.seriesRegistrations")}
                  stroke="hsl(199 89% 48%)"
                  strokeWidth={1.8}
                  fill="url(#registrationsFill)"
                  dot={false}
                  activeDot={{ r: 3 }}
                />
                <Line
                  type="monotone"
                  dataKey="bugs"
                  name={t("admin.dashboard.seriesBugs")}
                  stroke="hsl(350 84% 55%)"
                  strokeWidth={1.6}
                  dot={false}
                  activeDot={{ r: 3 }}
                />
                <Line
                  type="monotone"
                  dataKey="audit"
                  name={t("admin.dashboard.seriesAudit")}
                  stroke="hsl(262 83% 62%)"
                  strokeWidth={1.4}
                  dot={false}
                  activeDot={{ r: 3 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* 动态：两列共用一块面板，中间只留分隔线 */}
      <section className="glass-panel overflow-hidden">
        <div className="grid md:grid-cols-2 md:divide-x md:divide-border/45">
          <div className="pb-4">
            <div className="flex items-center justify-between px-5 pb-1 pt-5">
              <h2 className="text-[15px] font-semibold tracking-tight">{t("admin.dashboard.recentRegistrations")}</h2>
              <Link
                href={lp("/admin/review?tab=registrations")}
                className="inline-flex items-center gap-1 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
              >
                {t("common.viewAll")}
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="px-3 pt-2">
              {registrations.length === 0 ? (
                <p className="px-2 py-6 text-center text-[13px] text-muted-foreground">
                  {t("admin.registrations.empty")}
                </p>
              ) : (
                registrations.slice(0, 5).map((r) => (
                  <Link
                    key={r.id}
                    href={lp(`/admin/review?tab=registrations&q=${encodeURIComponent(r.name)}`)}
                    className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-muted/50"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-sky-500/10 text-[12px] font-semibold text-sky-700 dark:text-sky-400">
                      {r.name.slice(0, 1)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium leading-5">{r.name}</p>
                      <p className="truncate text-[11px] leading-4 text-muted-foreground">
                        {r.college}
                        {r.major ? ` · ${r.major}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
                          STATUS_CLASS[r.status] ?? "bg-muted text-muted-foreground"
                        )}
                      >
                        {regStatusLabel(r.status)}
                      </span>
                      <FormattedUserActionTime
                        utcIso={r.submitted_at}
                        className="text-[11px] leading-4 text-muted-foreground"
                      />
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>

          <div className="border-t border-border/45 pb-4 md:border-t-0">
            <div className="flex items-center justify-between px-5 pb-1 pt-5">
              <h2 className="text-[15px] font-semibold tracking-tight">{t("admin.dashboard.recentBugs")}</h2>
              <Link
                href={lp("/admin/review?tab=bugs")}
                className="inline-flex items-center gap-1 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
              >
                {t("common.viewAll")}
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
            <div className="px-3 pt-2">
              {bugs.length === 0 ? (
                <p className="px-2 py-6 text-center text-[13px] text-muted-foreground">
                  {t("admin.bugs.empty")}
                </p>
              ) : (
                bugs.slice(0, 5).map((b) => (
                  <Link
                    key={b.id}
                    href={lp("/admin/review?tab=bugs")}
                    className="flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-muted/50"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400">
                      <Bug className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium leading-5">{b.description}</p>
                      <p className="truncate text-[11px] leading-4 text-muted-foreground">
                        {b.receipt_code}
                        {b.contact_email ? ` · ${b.contact_email}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium leading-4",
                          STATUS_CLASS[b.resolved ? "resolved" : "open"] ?? "bg-muted text-muted-foreground"
                        )}
                      >
                        {bugStatusLabel(b.resolved)}
                      </span>
                      <FormattedUserActionTime
                        utcIso={b.created_at}
                        className="text-[11px] leading-4 text-muted-foreground"
                      />
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 访问来源：左侧 IP 聚合表（行内带占比条），右侧来源地区环形 */}
      <section className="glass-panel overflow-hidden">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="min-w-0">
            <div className="flex flex-col gap-2 px-5 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-muted-foreground" />
                <h2 className="text-[15px] font-semibold tracking-tight">
                  {t("admin.dashboard.accessStatsTitle")}
                </h2>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                {access ? (
                  <>
                    <span>
                      {t("admin.dashboard.accessUniqueIps")}
                      <span className="ml-1 font-semibold text-foreground tabular-nums">{access.unique_ips}</span>
                    </span>
                    <span className="h-1 w-1 rounded-full bg-border" aria-hidden />
                    <span>
                      {t("admin.dashboard.accessEvents")}
                      <span className="ml-1 font-semibold text-foreground tabular-nums">{access.total_events}</span>
                    </span>
                  </>
                ) : null}
                <Link
                  href={lp("/admin/stats/visits")}
                  className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
                >
                  {t("common.viewAll")}
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
            </div>

            <div className="px-4 pb-4 pt-2">
              {!access || access.top_ips.length === 0 ? (
                <p className="px-2 py-6 text-center text-[13px] text-muted-foreground">
                  {t("admin.dashboard.accessEmpty")}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="admin-table w-full min-w-[340px] text-[13px] sm:min-w-[560px]">
                    <thead>
                      <tr className="text-left text-[11px] text-muted-foreground">
                        <th className="px-3 py-2 font-medium">{t("admin.dashboard.accessColIp")}</th>
                        <th className="px-3 py-2 font-medium">{t("admin.dashboard.accessColRegion")}</th>
                        <th className="hidden px-3 py-2 font-medium sm:table-cell">{t("admin.dashboard.accessColSource")}</th>
                        <th className="px-3 py-2 text-right font-medium">{t("admin.dashboard.accessColCount")}</th>
                        <th className="px-3 py-2 font-medium">{t("admin.dashboard.accessColLastSeen")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {access.top_ips.slice(0, 6).map((s) => (
                        <tr
                          key={s.ip}
                          className="border-t border-border/50 transition-colors hover:bg-muted/40"
                        >
                          <td className="px-3 py-2.5 font-mono text-[12px]">{s.ip}</td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              {s.country_code || s.qqwry ? (
                                <CountryFlag code={s.country_code} qqwry={s.qqwry} asn={s.asn} org={s.org} />
                              ) : (
                                <span
                                  className={cn(
                                    "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium",
                                    regionBadgeClass(s.region)
                                  )}
                                >
                                  {regionLabel(s.region)}
                                </span>
                              )}
                              {locationLabel(s) !== regionLabel(s.region) ? (
                                <span className="text-[11px] text-muted-foreground">{locationLabel(s)}</span>
                              ) : null}
                            </div>
                          </td>
                          <td className="hidden px-3 py-2.5 sm:table-cell">
                            <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                              {s.admin_actions > 0 && (
                                <span className="rounded bg-muted px-1.5 py-0.5">
                                  {t("admin.dashboard.accessSourceAdmin")} ×{s.admin_actions}
                                </span>
                              )}
                              {s.registrations > 0 && (
                                <span className="rounded bg-muted px-1.5 py-0.5">
                                  {t("admin.dashboard.accessSourceRegistrations")} ×{s.registrations}
                                </span>
                              )}
                              {s.bugs > 0 && (
                                <span className="rounded bg-muted px-1.5 py-0.5">
                                  {t("admin.dashboard.accessSourceBugs")} ×{s.bugs}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center justify-end gap-2">
                              <span className="h-1 rounded-full bg-sky-500/70" style={{ width: `${Math.max(6, (s.total / maxIpTotal) * 56)}px` }} aria-hidden />
                              <span className="min-w-[2ch] text-right font-semibold tabular-nums">{s.total}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-muted-foreground">
                            {s.last_seen ? <FormattedUserActionTime utcIso={s.last_seen} /> : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-border/45 px-5 py-4 lg:border-l lg:border-t-0">
            <h2 className="text-[13px] font-semibold tracking-tight">{t("admin.dashboard.regionTitle")}</h2>
            {regionTotal === 0 ? (
              <p className="py-8 text-center text-[12px] text-muted-foreground">
                {t("admin.dashboard.accessEmpty")}
              </p>
            ) : (
              <div className="mt-3 flex items-center gap-4 lg:flex-col lg:items-stretch">
                <div className="relative h-[112px] w-[112px] shrink-0 self-center">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={regionData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={38}
                        outerRadius={54}
                        paddingAngle={2}
                        strokeWidth={0}
                      >
                        {regionData.map((s) => (
                          <Cell key={s.key} fill={s.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        formatter={(value, name) => [
                          `${Number(value)} · ${Math.round((Number(value) / regionTotal) * 100)}%`,
                          name,
                        ]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-[18px] font-semibold leading-none tabular-nums">{regionTotal}</span>
                    <span className="mt-1 text-[10px] text-muted-foreground">{t("admin.dashboard.accessColCount")}</span>
                  </div>
                </div>
                <div className="grid flex-1 gap-1.5">
                  {regionData.map((s) => (
                    <div key={s.key} className="flex items-center gap-2 text-[12px]">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.name}</span>
                      <span className="font-semibold tabular-nums">{s.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
