"use client";

/**
 * CommandMenu —— 后台全局命令面板（V1.0 交互改造 P0-1）
 *
 * 解决：37 个二级菜单只能靠肉眼在侧边栏里扫，找不到入口。
 * 行为：
 * - ⌘K / Ctrl+K 唤起（快捷键监听在 admin layout，本组件只负责弹层）；
 * - 输入即搜，匹配「页面名 / 分组名 / 原始 key」，支持中英文；
 * - ↑↓ 选择、Enter 直达、Esc 关闭、点击遮罩关闭；
 * - 记录最近访问 6 条（localStorage，按 id 去重），空输入时优先展示。
 *
 * 结构说明：弹层内容拆成内部 Panel，关闭即卸载 —— 查询串、高亮、最近访问
 * 因此天然重置，不需要在 effect 里 setState（避免级联渲染）。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import SearchIcon from "@/assets/icons/action/search.svg";
import X from "@/assets/icons/action/x.svg";
import ChevronRight from "@/assets/icons/navigation/chevron-right.svg";
import Clock from "@/assets/icons/status/clock.svg";
import { useI18n } from "@/i18n/provider";
import { cn } from "@/lib/utils";

export interface CommandItem {
  /** 稳定唯一 id，用于「最近访问」持久化（建议 `一级key>二级key`） */
  id: string;
  /** 屏显名称（已翻译） */
  label: string;
  /** 分组名（一级菜单，已翻译） */
  group: string;
  /** 已本地化的跳转地址 */
  href: string;
  /** 额外匹配词：原始 i18n key、英文名等 */
  keywords?: string;
}

const RECENT_KEY = "gdueca-admin-command-recent";
const RECENT_LIMIT = 6;

function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function pushRecent(id: string) {
  try {
    const prev = readRecent().filter((x) => x !== id);
    window.localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([id, ...prev].slice(0, RECENT_LIMIT))
    );
  } catch {
    /* localStorage 不可用时忽略 */
  }
}

/** 轻量匹配：名称 / 分组 / keywords 任一命中，大小写不敏感 */
function matches(item: CommandItem, q: string): boolean {
  const hay = `${item.label} ${item.group} ${item.keywords ?? ""}`.toLowerCase();
  return hay.includes(q);
}

export function CommandMenu({
  open,
  onOpenChange,
  items,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: CommandItem[];
}) {
  if (!open) return null;
  return <CommandPanel onClose={() => onOpenChange(false)} items={items} />;
}

function CommandPanel({
  items,
  onClose,
}: {
  items: CommandItem[];
  onClose: () => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recentIds] = useState<string[]>(() => readRecent());
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 焦点、滚动锁：只操作外部系统，不在 effect 里 setState
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => {
      document.body.style.overflow = prevOverflow;
      clearTimeout(timer);
    };
  }, []);

  // 高亮项滚进视野
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => matches(i, q));
  }, [items, query]);

  const recentItems = useMemo(
    () =>
      recentIds
        .map((id) => items.find((i) => i.id === id))
        .filter((i): i is CommandItem => Boolean(i)),
    [recentIds, items]
  );

  /** 空输入时的分组：最近访问 → 全部（已在最近里出现的不重复） */
  const grouped = useMemo(() => {
    const map = new Map<string, CommandItem[]>();
    const skipRecent = !query.trim();
    for (const item of filtered) {
      if (skipRecent && recentIds.includes(item.id)) continue;
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [filtered, query, recentIds]);

  /** 键盘导航使用的扁平顺序：最近访问在前 */
  const flat = useMemo(() => {
    if (query.trim()) return filtered;
    return [...recentItems, ...filtered.filter((i) => !recentIds.includes(i.id))];
  }, [query, filtered, recentItems, recentIds]);

  function go(item: CommandItem) {
    pushRecent(item.id);
    onClose();
    router.push(item.href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((v) => (flat.length === 0 ? 0 : (v + 1) % flat.length));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((v) => (flat.length === 0 ? 0 : (v - 1 + flat.length) % flat.length));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const item = flat[active];
      if (item) go(item);
    }
  }

  function renderRow(item: CommandItem, index: number) {
    const isActive = index === active;
    return (
      <button
        key={item.id}
        type="button"
        role="option"
        aria-selected={isActive}
        data-index={index}
        onMouseMove={() => setActive(index)}
        onClick={() => go(item)}
        className={cn(
          "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors",
          isActive ? "bg-sky-50 text-foreground dark:bg-sky-500/10" : "text-foreground/85 hover:bg-muted/60"
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
            isActive ? "bg-sky-500/12 text-sky-700 dark:text-sky-300" : "bg-muted text-muted-foreground"
          )}
        >
          <SearchIcon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-medium leading-5">{item.label}</span>
          <span className="block truncate text-[11.5px] leading-4 text-muted-foreground">
            {item.group}
          </span>
        </span>
        <ChevronRight
          aria-hidden="true"
          className={cn("h-3.5 w-3.5 shrink-0", isActive ? "text-sky-600" : "text-muted-foreground/50")}
        />
      </button>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-slate-950/35 px-4 pt-[10vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("admin.command.title")}
        className="w-full max-w-[560px] overflow-hidden rounded-2xl border border-border bg-background shadow-2xl"
        onKeyDown={onKeyDown}
      >
        {/* 输入行 */}
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <SearchIcon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder={t("admin.command.placeholder")}
            aria-label={t("admin.command.placeholder")}
            aria-controls="admin-command-list"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-muted-foreground/70"
          />
          <button
            type="button"
            aria-label="close"
            onClick={onClose}
            className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 结果区 */}
        <div
          id="admin-command-list"
          role="listbox"
          ref={listRef}
          className="max-h-[min(56vh,420px)] overflow-y-auto overscroll-contain p-2"
        >
          {flat.length === 0 ? (
            <p className="px-3 py-10 text-center text-[13px] text-muted-foreground">
              {t("admin.command.empty")}
            </p>
          ) : query.trim() ? (
            <div className="space-y-0.5">{filtered.map((item, i) => renderRow(item, i))}</div>
          ) : (
            <>
              {recentItems.length > 0 && (
                <section className="mb-1">
                  <h2 className="flex items-center gap-1.5 px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <Clock aria-hidden="true" className="h-3 w-3" />
                    {t("admin.command.recent")}
                  </h2>
                  <div className="space-y-0.5">
                    {recentItems.map((item, i) => renderRow(item, i))}
                  </div>
                </section>
              )}
              {grouped.map(([group, list]) => (
                <section key={group}>
                  <h2 className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {group}
                  </h2>
                  <div className="space-y-0.5">
                    {list.map((item) => renderRow(item, flat.findIndex((x) => x.id === item.id)))}
                  </div>
                </section>
              ))}
            </>
          )}
        </div>

        {/* 底部提示 */}
        <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/30 px-4 py-2 text-[11.5px] text-muted-foreground">
          <span className="truncate">{t("admin.command.hint")}</span>
          <span className="flex shrink-0 items-center gap-1">
            <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10.5px]">
              ↑↓
            </kbd>
            <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10.5px]">
              ↵
            </kbd>
            <kbd className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10.5px]">
              esc
            </kbd>
          </span>
        </div>
      </div>
    </div>
  );
}
