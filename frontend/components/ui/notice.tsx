"use client";

/**
 * Notice —— 轻量结果提示（V1.0 后台交互改造 P0-4）
 *
 * 设计取舍（与 SavedIndicator 并存，不互相替代）：
 * - 单条保存：继续用页头「已保存」对勾，保持安静调性；
 * - 批量 / 异步 / 失败：用本组件在顶部弹一条 3.5s 胶囊，失败可带「查看明细」回调。
 *
 * 用法（任意客户端组件内，无需 Context 传递）：
 *   notify({ kind: "success", message: t("...") });
 *   notify({ kind: "error", message: t("..."), description: "...", timeout: 6000 });
 *
 * 宿主 <NoticeHost /> 由后台 layout 挂载一次即可。
 */
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "@/lib/utils";

export type NoticeKind = "success" | "error" | "info" | "warning";

export interface NoticeOptions {
  kind?: NoticeKind;
  message: string;
  /** 第二行补充说明（失败原因、影响条数等） */
  description?: string;
  /** 自动消失毫秒数，默认 3500；传 0 表示只能手动关闭 */
  timeout?: number;
  /** 可选的「查看明细」动作 */
  action?: { label: string; onClick: () => void };
}

interface NoticeItem extends NoticeOptions {
  id: number;
}

const EVENT = "gdueca:notice";

/** 在任意客户端组件里调用；服务端渲染阶段调用会被静默忽略 */
export function notify(options: NoticeOptions | string) {
  if (typeof window === "undefined") return;
  const detail: NoticeOptions =
    typeof options === "string" ? { message: options } : options;
  window.dispatchEvent(new CustomEvent<NoticeOptions>(EVENT, { detail }));
}

const KIND_STYLE: Record<NoticeKind, { dot: string; ring: string }> = {
  success: { dot: "bg-emerald-500", ring: "ring-emerald-500/20" },
  error: { dot: "bg-destructive", ring: "ring-destructive/20" },
  info: { dot: "bg-sky-500", ring: "ring-sky-500/20" },
  warning: { dot: "bg-amber-500", ring: "ring-amber-500/20" },
};

export function NoticeHost() {
  const [items, setItems] = useState<NoticeItem[]>([]);

  useEffect(() => {
    let seed = 0;
    const timers = new Map<number, ReturnType<typeof setTimeout>>();

    function dismiss(id: number) {
      const t = timers.get(id);
      if (t) {
        clearTimeout(t);
        timers.delete(id);
      }
      setItems((prev) => prev.filter((n) => n.id !== id));
    }

    function onNotice(e: Event) {
      const detail = (e as CustomEvent<NoticeOptions>).detail;
      if (!detail?.message) return;
      const id = ++seed;
      // 最多同时 3 条，超出丢最旧的一条
      setItems((prev) => [...prev.slice(-2), { ...detail, id }]);
      const timeout = detail.timeout ?? 3500;
      if (timeout > 0) {
        timers.set(
          id,
          setTimeout(() => dismiss(id), timeout)
        );
      }
    }

    window.addEventListener(EVENT, onNotice);
    return () => {
      window.removeEventListener(EVENT, onNotice);
      for (const t of timers.values()) clearTimeout(t);
    };
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="notifications"
      aria-live="polite"
      className="pointer-events-none fixed left-1/2 top-3 z-[60] flex w-full max-w-[min(92vw,460px)] -translate-x-1/2 flex-col items-stretch gap-2 px-3"
    >
      <AnimatePresence initial={false}>
        {items.map((n) => {
          const style = KIND_STYLE[n.kind ?? "info"];
          return (
            <motion.div
              key={n.id}
              layout
              initial={{ opacity: 0, y: -10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              role="status"
              className={cn(
                "pointer-events-auto flex items-start gap-2.5 rounded-2xl border border-border/80 bg-background/95 px-4 py-2.5 shadow-lg ring-2 backdrop-blur-md",
                style.ring
              )}
            >
              <span
                aria-hidden="true"
                className={cn("mt-[7px] h-2 w-2 shrink-0 rounded-full", style.dot)}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-medium leading-5 text-foreground">
                  {n.message}
                </p>
                {n.description ? (
                  <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
                    {n.description}
                  </p>
                ) : null}
                {n.action ? (
                  <button
                    type="button"
                    onClick={() => {
                      n.action?.onClick();
                      setItems((prev) => prev.filter((x) => x.id !== n.id));
                    }}
                    className="mt-1 text-[12px] font-semibold text-sky-600 underline-offset-4 hover:underline"
                  >
                    {n.action.label}
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="close"
                onClick={() => setItems((prev) => prev.filter((x) => x.id !== n.id))}
                className="-mr-1 mt-0.5 shrink-0 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <span aria-hidden="true" className="block text-[13px] leading-none">
                  ✕
                </span>
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
