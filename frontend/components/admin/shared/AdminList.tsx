"use client";

/**
 * AdminList —— 后台数据列表统一公共组件（V0.5.7 / P2 能力扩展）
 *
 * 响应式硬性约定（禁止用 overflow-x:auto 适配移动端）：
 *   ≥768px：渲染原生 <table>（结构/类名与旧表格一致，PC 行为零变化）；
 *   <768px：每行渲染一张 AdminListCard（顶部复选框+标题+徽标，
 *           中部竖向键值对，底部操作按钮），搜索/筛选/多选/分页由
 *           调用方在外层实现，两端共用同一批数据与回调，功能不丢失。
 *
 * P2 新增（都可单项关闭）：
 *   1. 列显隐：工具条「列设置」勾选可见列，按列表签名持久化到 localStorage；
 *   2. 行密度：标准 / 紧凑两档，全局持久化；
 *   3. 表头吸顶：滚动时表头固定；
 *   4. 排序：列上标 `sortable` 后可点表头在「升序 / 降序 / 取消」间切换；
 *      默认只排当前页，需要跨页一致时传 `remoteSort` + `onSortChange` 交给后端；
 *   5. 全屏：工具条「全屏」铺满视口，Esc 退出（仅桌面端）。
 *
 * 用法：替换原 `<div className="overflow-x-auto"><table/></div>`，
 * 外层保留 Card > CardContent(p-0) 容器即可。
 */
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/provider";
import { AdminListCard } from "./AdminListCard";
import { Skeleton } from "@/components/ui/skeleton";
import SlidersHorizontal from "@/assets/icons/action/sliders-horizontal.svg";
import Check from "@/assets/icons/action/check.svg";
import LayoutGrid from "@/assets/icons/navigation/layout-grid.svg";
import ArrowUp from "@/assets/icons/navigation/arrow-up.svg";
import ArrowDown from "@/assets/icons/navigation/arrow-down.svg";
import Maximize from "@/assets/icons/navigation/maximize.svg";
import Minimize from "@/assets/icons/navigation/minimize.svg";

/* ============================ 视图偏好存储 ============================ */
/**
 * 密度 / 列显隐属于「用户在本机的偏好」，存 localStorage。
 * 用 useSyncExternalStore 读取：既不触发 effect 内 setState，也不会 SSR 水合不一致。
 */
const DENSITY_KEY = "gdueca-admin-list-density";
const COLS_PREFIX = "gdueca-admin-list-cols:";
const viewListeners = new Set<() => void>();

function emitViewChange() {
  viewListeners.forEach((fn) => fn());
}
function subscribeView(fn: () => void) {
  viewListeners.add(fn);
  return () => {
    viewListeners.delete(fn);
  };
}
function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function writeStorage(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* 本地存储不可用时静默降级为不持久化 */
  }
  emitViewChange();
}

type Density = "cozy" | "compact";

function useDensity(): Density {
  const raw = useSyncExternalStore(
    subscribeView,
    () => readStorage(DENSITY_KEY),
    () => ""
  );
  return raw === "compact" ? "compact" : "cozy";
}

function useHiddenColumns(id: string): string[] {
  const raw = useSyncExternalStore(
    subscribeView,
    () => readStorage(COLS_PREFIX + id),
    () => ""
  );
  return useMemo(() => {
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((x): x is string => typeof x === "string")
        : [];
    } catch {
      return [];
    }
  }, [raw]);
}

/* ============================ 类型定义 ============================ */

export interface AdminListColumn<T> {
  key: string;
  /** 表头内容 */
  header?: ReactNode;
  /** th 附加类（宽度/对齐，如 w-[12%]、text-right） */
  headerClassName?: string;
  /** td 附加类；可按行动态（如编辑行高亮） */
  cellClassName?: string | ((row: T) => string);
  /** 单元格内容（PC 表格 + 移动卡片键值区共用） */
  render: (row: T) => ReactNode;
  /** 移动端卡片字段名；不填则该列不进入卡片键值区（选择/操作等） */
  mobileLabel?: ReactNode;
  /** 移动端字段值（默认取 render(row)） */
  mobileRender?: (row: T) => ReactNode;
  /** 移动端键值区外层附加类 */
  mobileFieldClassName?: string;
  /** 移动端值用等宽字体 */
  mobileMono?: boolean;

  /** P2：表头可点排序（当前页内排序） */
  sortable?: boolean;
  /** P2：排序取值；不填则取 `row[key]`，取不到按空串处理 */
  sortValue?: (row: T) => string | number | null | undefined;
  /** P2：默认不允许在「列设置」里隐藏（如主标识列） */
  alwaysVisible?: boolean;
}

export interface AdminListProps<T> {
  rows: T[];
  rowKey: (row: T) => string | number;
  columns: AdminListColumn<T>[];

  /** 行内操作：PC 末列右对齐；移动端卡片底部 */
  actions?: (row: T) => ReactNode;
  actionsHeader?: ReactNode;
  /** 操作列 th 附加类（宽度，如 w-[13%]） */
  actionsHeaderClassName?: string;

  /** 多选（不传则无选择列/卡片复选框） */
  selectable?: boolean;
  selectedKeys?: Set<string | number>;
  onToggleOne?: (row: T) => void;
  onToggleAll?: () => void;
  allSelected?: boolean;
  /** 部分选中态（表头/移动全选条的横线） */
  indeterminate?: boolean;
  /** 部分行不可选（如自己、已处理申请） */
  isRowSelectable?: (row: T) => boolean;
  /** 是否显示表头选择框（用户页仅超管显示） */
  showHeaderCheckbox?: boolean;
  /** PC 端自定义表头选择控件（如 Square/SquareCheck 图标按钮），默认原生 checkbox */
  renderHeaderSelection?: () => ReactNode;
  /** PC 端自定义行选择控件；默认原生 checkbox */
  renderRowSelection?: (row: T) => ReactNode;
  /** 移动端全选条文案（全选条仅在 selectable 时出现） */
  selectAllLabel?: ReactNode;
  selectedCountLabel?: ReactNode;
  checkboxAriaLabel?: (row: T) => string;

  /** 空态（两种布局共用） */
  empty?: ReactNode;

  /**
   * 加载态（V1.0 交互改造 P0-3）：为 true 时渲染骨架屏，桌面 6 行 / 移动 3 卡。
   * 与 `empty` 的视觉必须区分开——骨架代表「还在来」，空态代表「确实没有」。
   */
  loading?: boolean;

  /**
   * P2：服务端排序模式。
   * 传了本属性（哪怕是 null）即表示「排序交给后端」：组件不再本地排序，
   * 排序状态与「哪些列可排」由调用方维护，保证分页列表跨页顺序一致。
   */
  remoteSort?: { key: string; dir: "asc" | "desc" } | null;
  onSortChange?: (next: { key: string; dir: "asc" | "desc" } | null) => void;

  /** P2：桌面端表格上方的工具条（列设置 / 行密度）。个别页面如需完全裸表可关掉 */
  showToolbar?: boolean;
  /** P2：表头吸顶（默认开） */
  stickyHeader?: boolean;
  /**
   * P2：列显隐偏好存储用的列表标识。
   * 建议各页显式传稳定 id（如 "admin.users"）——缺省回退到「列 key 拼接」的签名，
   * 两张不同业务但列结构恰好相同的表会共用同一份偏好（串味）。
   */
  settingsId?: string;

  /** 样式透传（保持各页 PC 原样） */
  tableClassName?: string;
  tableHeadClassName?: string;
  headRowClassName?: string;
  /** 表头/单元格基础内边距（部分页面为 px-3 py-2） */
  headerCellBaseClassName?: string;
  cellBaseClassName?: string;
  /** 表头文字附加类（个别页面表头由 thead 统一控制，传 "" 去除） */
  headerCellTextClassName?: string;
  /** 选择列 th/td 类（默认 w-[4%] / 空） */
  selectionHeaderClassName?: string;
  /** 操作按钮容器类（默认右对齐 flex justify-end gap-1） */
  actionsContainerClassName?: string;
  rowClassName?: string | ((row: T) => string);
  /** 移动端卡片列表容器附加类（默认 p-3 space-y-3，适配 CardContent p-0） */
  mobileContainerClassName?: string;
  /** 移动端卡片标题（必填：卡片主标识，如用户名/活动名） */
  mobileTitle: (row: T) => ReactNode;
  /** 移动端卡片右上角徽标（状态/角色等） */
  mobileBadge?: (row: T) => ReactNode;
}

/* ============================ 组件 ============================ */

export function AdminList<T>({
  rows,
  rowKey,
  columns,
  actions,
  actionsHeader,
  actionsHeaderClassName,
  selectable = false,
  selectedKeys,
  onToggleOne,
  onToggleAll,
  allSelected = false,
  indeterminate = false,
  isRowSelectable,
  showHeaderCheckbox = true,
  selectAllLabel,
  selectedCountLabel,
  checkboxAriaLabel,
  empty,
  loading = false,
  showToolbar = true,
  stickyHeader = true,
  settingsId,
  remoteSort,
  onSortChange,
  tableClassName = "w-full text-sm",
  tableHeadClassName = "border-b border-border bg-muted/30",
  headRowClassName = "text-left",
  headerCellBaseClassName = "px-3 py-3",
  cellBaseClassName = "px-3 py-3",
  headerCellTextClassName = "font-medium text-muted-foreground",
  selectionHeaderClassName = "w-[4%]",
  actionsContainerClassName = "flex justify-end gap-1",
  rowClassName = "border-b border-border last:border-0 hover:bg-muted/20 align-top",
  mobileContainerClassName = "p-3 space-y-3",
  mobileTitle,
  mobileBadge,
  renderHeaderSelection,
  renderRowSelection,
}: AdminListProps<T>) {
  const { t } = useI18n();
  const density = useDensity();
  const listId = settingsId ?? columns.map((c) => c.key).join("|");
  const hidden = useHiddenColumns(listId);
  const [colsOpen, setColsOpen] = useState(false);
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  /** P2：全屏查看（仅桌面端），把长表铺满视口，Esc 退出 */
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  /* ---------- 列显隐 ---------- */
  const visibleColumns = useMemo(() => {
    const shown = columns.filter((c) => !hidden.includes(c.key));
    // 至少保留一列可见，避免用户把整张表关空
    return shown.length > 0 ? shown : columns.slice(0, 1);
  }, [columns, hidden]);

  function toggleColumn(key: string) {
    const next = hidden.includes(key)
      ? hidden.filter((k) => k !== key)
      : [...hidden, key];
    // 不允许隐藏到 0 列
    if (columns.length - next.length < 1) return;
    writeStorage(COLS_PREFIX + listId, next.length ? JSON.stringify(next) : "");
  }

  function resetColumns() {
    writeStorage(COLS_PREFIX + listId, "");
  }

  /* ---------- 排序 ---------- */
  // 服务端模式下只读外部状态，本地模式下用内部 state（默认只排当前页）
  const effectiveSort = remoteSort !== undefined ? remoteSort : sort;
  const sortedRows = useMemo(() => {
    if (remoteSort !== undefined) return rows;
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortable) return rows;
    const valueOf = (row: T): string | number => {
      const raw = col.sortValue
        ? col.sortValue(row)
        : (row as Record<string, unknown>)[col.key];
      if (typeof raw === "number") return raw;
      if (raw === null || raw === undefined) return "";
      return String(raw);
    };
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (typeof av === "number" && typeof bv === "number") return dir * (av - bv);
      return dir * String(av).localeCompare(String(bv), undefined, { numeric: true });
    });
  }, [rows, columns, sort, remoteSort]);

  function toggleSort(key: string) {
    const prev = effectiveSort;
    const next =
      !prev || prev.key !== key
        ? { key, dir: "asc" as const }
        : prev.dir === "asc"
          ? { key, dir: "desc" as const }
          : null;
    if (remoteSort !== undefined) onSortChange?.(next);
    else setSort(next);
  }

  if (loading) {
    const cells = columns.length + (selectable ? 1 : 0) + (actions ? 1 : 0);
    return (
      <>
        {/* 桌面骨架：表头 + 6 行 */}
        <div className="hidden md:block" aria-hidden="true">
          <div className={cn("flex gap-3 border-b border-border bg-muted/30", headerCellBaseClassName)}>
            {Array.from({ length: cells }).map((_, i) => (
              <Skeleton key={i} className={cn("h-3", i === 0 ? "w-[12%] shrink-0" : "flex-1")} />
            ))}
          </div>
          {Array.from({ length: 6 }).map((_, r) => (
            <div
              key={r}
              className={cn("flex gap-3 border-b border-border last:border-0", cellBaseClassName)}
            >
              {Array.from({ length: cells }).map((_, c) => (
                <Skeleton key={c} className={cn("h-3", c === 0 ? "w-[12%] shrink-0" : "flex-1")} />
              ))}
            </div>
          ))}
        </div>

        {/* 移动骨架：3 张卡片 */}
        <div className={cn("space-y-3 md:hidden", mobileContainerClassName)} aria-hidden="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-2.5 rounded-xl border border-border p-3">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-3/4" />
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="mt-1 h-8 w-full" rounded="full" />
            </div>
          ))}
        </div>
      </>
    );
  }

  if (rows.length === 0 && empty) {
    return <>{empty}</>;
  }

  const rowSelected = (row: T) => !!selectedKeys?.has(rowKey(row));
  const rowSelectable = (row: T) =>
    selectable && (!isRowSelectable || isRowSelectable(row));

  const headerSelectionNode =
    selectable && showHeaderCheckbox && onToggleAll
      ? (renderHeaderSelection?.() ?? (
          <input
            type="checkbox"
            checked={allSelected}
            ref={(el) => {
              if (el) el.indeterminate = !allSelected && indeterminate;
            }}
            onChange={onToggleAll}
            className="h-4 w-4 accent-primary cursor-pointer"
            aria-label={typeof selectAllLabel === "string" ? selectAllLabel : undefined}
          />
        ))
      : null;

  const compact = density === "compact";
  const stickyThClass = stickyHeader
    ? "sticky top-0 z-10 bg-muted/95 backdrop-blur-sm border-b border-border"
    : undefined;
  const densityClass = compact ? "[&_td]:!py-1.5 [&_th]:!py-2" : undefined;

  /** 单列的表头：可排序时渲染成按钮 */
  const renderHeaderCell = (c: AdminListColumn<T>) => {
    const active = effectiveSort?.key === c.key;
    if (!c.sortable) return c.header;
    return (
      <button
        type="button"
        onClick={() => toggleSort(c.key)}
        className={cn(
          "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:text-foreground",
          active && "text-foreground"
        )}
        aria-label={
          active && effectiveSort?.dir === "asc"
            ? t("admin.list.sortDesc")
            : t("admin.list.sortAsc")
        }
        title={t("admin.list.sortAsc")}
      >
        <span>{c.header}</span>
        {active ? (
          effectiveSort?.dir === "asc" ? (
            <ArrowUp className="h-3 w-3" />
          ) : (
            <ArrowDown className="h-3 w-3" />
          )
        ) : (
          <ArrowUp className="h-3 w-3 opacity-30" />
        )}
      </button>
    );
  };

  return (
    <>
      {/* ===== 桌面端（≥768px）：原生表格，结构/样式与旧实现一致 ===== */}
      <div
        className={cn(
          "hidden md:block",
          fullscreen &&
            "fixed inset-0 z-50 flex flex-col overflow-hidden bg-background p-3 shadow-2xl"
        )}
      >
        {showToolbar && (
          <div className="flex items-center justify-end gap-1 px-2 pt-2">
            {/* 全屏切换 */}
            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border/60 px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title={
                fullscreen ? t("admin.list.fullscreenExit") : t("admin.list.fullscreen")
              }
            >
              {fullscreen ? (
                <Minimize className="h-3.5 w-3.5" />
              ) : (
                <Maximize className="h-3.5 w-3.5" />
              )}
              <span className="hidden lg:inline">
                {fullscreen
                  ? t("admin.list.fullscreenExit")
                  : t("admin.list.fullscreen")}
              </span>
            </button>
            {/* 行密度切换 */}
            <button
              type="button"
              onClick={() => writeStorage(DENSITY_KEY, compact ? "cozy" : "compact")}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border/60 px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title={t("admin.list.density")}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">
                {compact ? t("admin.list.densityCompact") : t("admin.list.densityCozy")}
              </span>
            </button>
            {/* 列设置 */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setColsOpen((v) => !v)}
                aria-expanded={colsOpen}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs transition-colors",
                  hidden.length > 0
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/60 text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
                title={t("admin.list.columns")}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">{t("admin.list.columns")}</span>
                {hidden.length > 0 && <span className="tabular-nums">{columns.length - hidden.length}/{columns.length}</span>}
              </button>

              {colsOpen && (
                <>
                  {/* 点外部关闭 */}
                  <button
                    type="button"
                    aria-label="close"
                    className="fixed inset-0 z-20 cursor-default"
                    onClick={() => setColsOpen(false)}
                  />
                  <div className="absolute right-0 top-full z-30 mt-1 w-56 rounded-lg border border-border bg-popover p-2 shadow-lg">
                    <div className="px-2 pb-1 pt-1 text-xs text-muted-foreground">
                      {t("admin.list.columnsHint")}
                    </div>
                    <div className="max-h-64 overflow-y-auto">
                      {columns.map((c) => {
                        const isHidden = hidden.includes(c.key);
                        const locked = c.alwaysVisible;
                        return (
                          <button
                            key={c.key}
                            type="button"
                            disabled={locked}
                            onClick={() => toggleColumn(c.key)}
                            className={cn(
                              "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors",
                              locked ? "cursor-not-allowed opacity-60" : "hover:bg-accent",
                              isHidden && "text-muted-foreground"
                            )}
                          >
                            <span
                              className={cn(
                                "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                                !isHidden ? "border-primary bg-primary text-primary-foreground" : "border-border"
                              )}
                            >
                              {!isHidden && <Check className="h-3 w-3" />}
                            </span>
                            <span className="truncate">
                              {typeof c.header === "string" ? c.header : c.key}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={resetColumns}
                      disabled={hidden.length === 0}
                      className="mt-1 w-full rounded px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {t("admin.list.reset")}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        <div className={cn(densityClass, fullscreen && "flex-1 overflow-auto")}>
          <table className={cn("admin-table", tableClassName)}>
            <thead className={tableHeadClassName}>
              <tr className={headRowClassName}>
                {headerSelectionNode && (
                  <th className={cn(headerCellBaseClassName, selectionHeaderClassName, stickyThClass)}>
                    {headerSelectionNode}
                  </th>
                )}
                {visibleColumns.map((c) => {
                  const active = effectiveSort?.key === c.key;
                  return (
                    <th
                      key={c.key}
                      className={cn(
                        headerCellBaseClassName,
                        headerCellTextClassName,
                        c.headerClassName,
                        stickyThClass
                      )}
                      aria-sort={
                        active
                          ? effectiveSort?.dir === "asc"
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                    >
                      {renderHeaderCell(c)}
                    </th>
                  );
                })}
                {actions && (
                  <th className={cn(headerCellBaseClassName, headerCellTextClassName, "text-right", actionsHeaderClassName, stickyThClass)}>
                    {actionsHeader}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row) => (
                <tr
                  key={rowKey(row)}
                  className={cn(
                    typeof rowClassName === "function" ? rowClassName(row) : rowClassName
                  )}
                >
                  {selectable && (
                    <td className={cellBaseClassName}>
                      {rowSelectable(row)
                        ? (renderRowSelection?.(row) ??
                            (onToggleOne && (
                              <input
                                type="checkbox"
                                checked={rowSelected(row)}
                                onChange={() => onToggleOne(row)}
                                className="h-4 w-4 accent-primary cursor-pointer"
                                aria-label={checkboxAriaLabel?.(row)}
                              />
                            )))
                        : null}
                    </td>
                  )}
                  {visibleColumns.map((c) => (
                    <td
                      key={c.key}
                      className={cn(
                        cellBaseClassName,
                        typeof c.cellClassName === "function"
                          ? c.cellClassName(row)
                          : c.cellClassName
                      )}
                    >
                      {c.render(row)}
                    </td>
                  ))}
                  {actions && (
                    <td className={cellBaseClassName}>
                      <div className={actionsContainerClassName}>{actions(row)}</div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ===== 移动端（<768px）：卡片式，禁止横向滚动 ===== */}
      <div className={cn("md:hidden", mobileContainerClassName)}>
        {selectable && onToggleAll && (
          <div className="flex items-center gap-2 px-1 text-sm">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = !allSelected && indeterminate;
              }}
              onChange={onToggleAll}
              className="h-4 w-4 accent-primary cursor-pointer"
            />
            <span>{selectAllLabel}</span>
            {selectedCountLabel && (
              <span className="ml-auto text-xs text-muted-foreground">
                {selectedCountLabel}
              </span>
            )}
          </div>
        )}

        {sortedRows.map((row) => (
          <AdminListCard
            key={rowKey(row)}
            selected={rowSelected(row)}
            checked={rowSelected(row)}
            onToggle={
              rowSelectable(row) && onToggleOne
                ? () => onToggleOne(row)
                : undefined
            }
            checkboxAriaLabel={checkboxAriaLabel?.(row)}
            title={mobileTitle(row)}
            badge={mobileBadge?.(row)}
            fields={visibleColumns
              .filter((c) => c.mobileLabel !== undefined)
              .map((c) => ({
                label: c.mobileLabel as ReactNode,
                value: (c.mobileRender ?? c.render)(row),
                mono: c.mobileMono,
                className: c.mobileFieldClassName,
              }))}
            actions={actions?.(row)}
          />
        ))}
      </div>
    </>
  );
}
