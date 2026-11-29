"use client";

/**
 * Skeleton —— 通用骨架占位（V1.0 后台交互改造 P0-3）
 *
 * 只做一件事：给「数据在路上」一个形状，避免用户把加载态误读成空数据。
 * 用 `animate-pulse` + `bg-muted`，不引入第三方库。
 */
import { cn } from "@/lib/utils";

export function Skeleton({
  className,
  rounded = "md",
}: {
  className?: string;
  /** 圆角档位：md 常规条、full 胶囊、xl 卡片 */
  rounded?: "md" | "full" | "xl";
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "block animate-pulse bg-muted",
        rounded === "full" ? "rounded-full" : rounded === "xl" ? "rounded-xl" : "rounded-md",
        className
      )}
    />
  );
}
