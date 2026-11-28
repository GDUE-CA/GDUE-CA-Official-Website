"use client";

/**
 * AdminPageHeader —— 后台页面统一标题区（HIG Large Title）
 *
 * - 桌面：标题/说明左，操作按钮右对齐
 * - 移动：标题在上，操作按钮另起一行并可等分铺满（点击区域 ≥44px）
 *
 * 只负责排版，不限制内容宽度（数据表页需要宽容器，设置页用 SettingsPage）。
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function AdminPageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between",
        className
      )}
    >
      <div className="min-w-0">
        <h1 className="font-display tracking-tight text-foreground">{title}</h1>
        {description ? (
          <p className="mt-1.5 max-w-prose text-[13px] leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end [&>*]:max-sm:flex-1">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
