"use client";

/**
 * HIG 设置面板原子组件（苹果 Human Interface Guidelines · Grouped Settings）
 *
 * 设计约束（与官网玻璃材质共用一套 token，仅重排内容区控件）：
 * - 分组：标题 13px 全大写、正文分组列表（glass-panel）内自带发丝分隔线，组下配说明文字
 * - 行高：单行最小 52px（触控目标 ≥ 44px），标签 15px、说明 13px、正文行距 1.5
 * - 开关：51×31 iOS 比例滑块开关（switch），不再用「开/关」文字按钮
 * - 二选一 / 三选一：分段控件（segmented control），不再用一排 outline 按钮
 * - 取值选择：右对齐选择器 + 右侧 chevron（picker row）
 * - 输入：行内右对齐单行输入 / 分组内整行多行输入，聚焦才浮起底色
 * - 危险动作：红色文字行，二次确认交给调用方
 *
 * 只做展示与交互外观，不含任何业务请求逻辑。
 */
import * as React from "react";
import { cn } from "@/lib/utils";
import ChevronRight from "@/assets/icons/navigation/chevron-right.svg";
import ChevronDown from "@/assets/icons/navigation/chevron-down.svg";
import Check from "@/assets/icons/action/check.svg";
import { Button } from "@/components/ui/button";
import Loader2 from "@/assets/icons/status/loader-2.svg";

/** 设置页容器：大标题 + 说明 + 最大 720px 阅读宽度（HIG 强调单列、左对齐、留白） */
export function SettingsPage({
  title,
  description,
  actions,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 pb-16">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <h1 className="font-display text-[30px] font-semibold leading-tight tracking-tight">
            {title}
          </h1>
          {description ? (
            <p className="max-w-prose text-[13px] leading-relaxed text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

/** 分组：小写栏目名（可选）+ 圆角列表容器 + 组脚注 */
export function SettingsSection({
  title,
  footer,
  children,
  className,
}: {
  title?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-2.5", className)}>
      {title ? (
        <h2 className="px-4 text-[13px] font-semibold uppercase tracking-[0.06em] text-muted-foreground/80">
          {title}
        </h2>
      ) : null}
      <div className="glass-panel overflow-hidden">{children}</div>
      {footer ? (
        <p className="px-4 text-[13px] leading-relaxed text-muted-foreground">{footer}</p>
      ) : null}
    </section>
  );
}

const ROW_BASE =
  "flex w-full items-center gap-4 px-4 py-3.5 text-left " +
  "[&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45";

/** 一行设置：左侧标签 + 说明，右侧控件（开关 / 选择器 / 数值 / 按钮） */
export function SettingsRow({
  label,
  description,
  control,
  onClick,
  chevron = false,
  destructive = false,
  disabled = false,
  className,
}: {
  label: React.ReactNode;
  description?: React.ReactNode;
  control?: React.ReactNode;
  onClick?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const content = (
    <>
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "text-[15px] font-medium leading-snug",
            destructive ? "text-destructive" : "text-foreground"
          )}
        >
          {label}
        </div>
        {description ? (
          <div className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
            {description}
          </div>
        ) : null}
      </div>
      {control}
      {chevron ? (
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/70" />
      ) : null}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
          ROW_BASE,
          "transition-colors hover:bg-black/[0.03] active:bg-black/[0.06] disabled:opacity-50 dark:hover:bg-white/[0.04] dark:active:bg-white/[0.07]",
          className
        )}
      >
        {content}
      </button>
    );
  }
  return <div className={cn(ROW_BASE, className)}>{content}</div>;
}

/** 只读取值行（右侧灰字），用于展示配置结果 */
export function SettingsValueRow({
  label,
  value,
  description,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  description?: React.ReactNode;
}) {
  return (
    <SettingsRow
      label={label}
      description={description}
      control={
        <span className="max-w-[45%] truncate text-right text-[15px] text-muted-foreground">
          {value}
        </span>
      }
    />
  );
}

/** iOS 比例开关（51×31），点击整行不触发，仅开关本体可点 */
export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full transition-colors duration-200",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-45",
        checked
          ? "bg-sky-500 shadow-[inset_0_0_0_1px_rgba(14,165,233,0.35)]"
          : "bg-black/15 dark:bg-white/25"
      )}
    >
      <span
        className={cn(
          "pointer-events-none block h-[27px] w-[27px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.28)]",
          "transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          checked ? "translate-x-[22px]" : "translate-x-[2px]"
        )}
      />
    </button>
  );
}

/** 分段控件：等价选项切换（2–4 项），替代一排并列按钮 / 下划线 Tab */
export function SegmentedControl({
  options,
  value,
  onChange,
  className,
  ariaLabel,
}: {
  options: { value: string; label: React.ReactNode }[];
  value: string;
  onChange: (next: string) => void;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex w-full gap-1 rounded-[10px] bg-black/[0.05] p-[3px] dark:bg-white/[0.08]",
        className
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "min-h-[32px] flex-1 rounded-[8px] px-3 text-[13px] font-medium transition-all duration-150",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "bg-white text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.12)] dark:bg-white/20"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** 行内选择器：右对齐取值 + chevron（HIG picker row） */
export function SelectControl({
  value,
  onChange,
  options,
  disabled = false,
  ariaLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  options: { value: string; label: string }[];
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <div className="relative inline-flex max-w-[52%] items-center">
      <select
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "h-9 max-w-full appearance-none truncate rounded-lg bg-transparent pl-2 pr-7 text-right text-[15px] font-medium text-sky-600",
          "outline-none transition-colors hover:text-sky-700 focus-visible:ring-2 focus-visible:ring-ring",
          "disabled:cursor-not-allowed disabled:opacity-50 dark:text-sky-400 dark:hover:text-sky-300"
        )}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="text-foreground">
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1 h-3.5 w-3.5 text-muted-foreground" />
    </div>
  );
}

/** 行内单行输入：标签左、输入右对齐（HIG 表单行） */
export function TextFieldRow({
  label,
  description,
  value,
  onChange,
  placeholder,
  type = "text",
  disabled = false,
  id,
  maxLength,
  error,
  field,
}: {
  label: React.ReactNode;
  description?: React.ReactNode;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
  id?: string;
  maxLength?: number;
  /** 服务端字段级错误（data-field 与 1001 errors[].field 对齐） */
  error?: string | null;
  field?: string;
}) {
  return (
    <div
      data-field={field}
      className="[&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45"
    >
      <SettingsRow
        label={label}
        description={description}
        control={
          <input
            id={id}
            type={type}
            value={value}
            disabled={disabled}
            maxLength={maxLength}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={!!error}
            className={cn(
              "h-9 w-[46%] min-w-[140px] rounded-lg bg-black/[0.045] px-3 text-right text-[15px] text-foreground",
              "outline-none ring-1 ring-transparent transition placeholder:text-muted-foreground/60",
              "focus:bg-white focus:ring-sky-400/60 dark:bg-white/[0.06] dark:focus:bg-white/10",
              "disabled:opacity-50",
              error && "ring-destructive/60 focus:ring-destructive/70"
            )}
          />
        }
      />
      {error ? <p className="px-4 pb-3 text-[12px] text-destructive">{error}</p> : null}
    </div>
  );
}

/**
 * 分组内整行多行输入（长文本 / 列表），标签与说明在上、输入框整行。
 * monospace 变体用于 IP 列表这类机器可读内容。
 */
export function TextAreaRow({
  label,
  description,
  value,
  onChange,
  placeholder,
  rows = 3,
  mono = false,
  id,
  error,
  field,
}: {
  label: React.ReactNode;
  description?: React.ReactNode;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  mono?: boolean;
  id?: string;
  error?: string | null;
  field?: string;
}) {
  return (
    <div
      data-field={field}
      className="px-4 py-3.5 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45"
    >
      <label htmlFor={id} className="text-[15px] font-medium leading-snug text-foreground">
        {label}
      </label>
      {description ? (
        <div className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{description}</div>
      ) : null}
      <textarea
        id={id}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        className={cn(
          "mt-2.5 w-full resize-y rounded-[10px] bg-black/[0.045] px-3 py-2.5 text-[14px] leading-relaxed text-foreground",
          "outline-none ring-1 ring-transparent transition placeholder:text-muted-foreground/60",
          "focus:bg-white focus:ring-sky-400/60 dark:bg-white/[0.06] dark:focus:bg-white/10",
          mono && "font-mono text-[13px]",
          error && "ring-destructive/60"
        )}
      />
      {error ? <p className="mt-1.5 text-[12px] text-destructive">{error}</p> : null}
    </div>
  );
}

/** 自定义下拉（如 TimezoneSelect）套 HIG picker 外观：右对齐 + chevron */
export function PickerFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative inline-flex max-w-[55%] items-center">
      {children}
      <ChevronDown className="pointer-events-none absolute right-1 h-3.5 w-3.5 text-muted-foreground" />
    </div>
  );
}

/** 分组底部的保存条（左说明 / 右按钮 + 保存结果），与行之间用同款发丝线 */
export function SettingsSaveBar({
  saving,
  saved,
  error,
  onSave,
  saveLabel,
  savedLabel,
  note,
  extra,
  disabled = false,
}: {
  saving?: boolean;
  saved?: boolean;
  error?: string | null;
  onSave: () => void;
  saveLabel: string;
  savedLabel?: string;
  note?: React.ReactNode;
  extra?: React.ReactNode;
  /** 无脏态时置灰保存按钮（个人设置页统一用脏态控制，避免误点） */
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45">
      <div className="min-w-0 text-[13px] leading-relaxed text-muted-foreground">
        {error ? (
          <span className="text-destructive">{error}</span>
        ) : saved ? (
          <span className="inline-flex items-center gap-1 text-emerald-600">
            <Check className="h-4 w-4" />
            {savedLabel}
          </span>
        ) : (
          note
        )}
      </div>
      <div className="flex items-center gap-2">
        {extra}
        <Button size="sm" onClick={onSave} disabled={saving || disabled}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}

/** 警示条：不发散成大横幅，做成与分组同宽的圆角提示块 */
export function Notice({
  children,
  tone = "warning",
}: {
  children: React.ReactNode;
  tone?: "warning" | "info";
}) {
  return (
    <div
      role="alert"
      className={cn(
        "rounded-[14px] border px-4 py-3 text-[13px] leading-relaxed",
        tone === "warning"
          ? "border-amber-400/40 bg-amber-50/70 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200"
          : "border-sky-400/40 bg-sky-50/70 text-sky-900 dark:bg-sky-500/10 dark:text-sky-200"
      )}
    >
      {children}
    </div>
  );
}
