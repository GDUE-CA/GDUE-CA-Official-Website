"use client";

/**
 * 客户端 i18n Provider 与 Hook
 *
 * 纯翻译职责——时区逻辑已完全解耦到 `useEffectiveTimezone()`
 * （frontend/lib/hooks/useEffectiveTimezone.ts），两个组件互不依赖。
 */
import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import type { Locale } from "@/lib/i18n";
import type { Messages } from "@/i18n/dictionary";
import type { I18nMsg } from "@/types/response";
import { useEffectiveTimezone } from "@/lib/hooks/useEffectiveTimezone";
import { setErrorLocale, setErrorMessages } from "@/lib/api/errorMessages";

interface I18nContextValue {
  locale: Locale;
  messages: Messages;
  t: (key: string, vars?: Record<string, string | number>) => string;
  /** 把后端 I18nMsg（字符串或 {key, params}）渲染成当前语言下的字符串 */
  renderMsg: (msg: I18nMsg) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

/** 已告警的缺失 key（每 key 每会话仅告警一次，避免控制台刷屏） */
const warnedMissingKeys = new Set<string>();

/**
 * 文案兜底策略（V0.6.1 需求2）场景 2：i18n key 不存在时的降级处理。
 * 开发环境：浏览器控制台告警一次，提示补齐翻译；
 * 生产环境：静默，仅按既有行为原样输出 key 名（防页面空白）。
 * 仅浏览器端告警——SSR / 构建期调用不打服务端日志。
 */
function warnMissingKey(key: string): void {
  if (
    process.env.NODE_ENV === "development" &&
    typeof window !== "undefined" &&
    !warnedMissingKeys.has(key)
  ) {
    warnedMissingKeys.add(key);
    console.warn(`[i18n] 缺失翻译 key：${key}（已按兜底策略原样输出 key 名，请补齐 13 语种词条）`);
  }
}

function lookup(
  messages: Messages,
  key: string,
  vars?: Record<string, string | number>
): string {
  const parts = key.split(".");
  let result: unknown = messages;
  for (const part of parts) {
    if (result && typeof result === "object" && part in result) {
      result = (result as Record<string, unknown>)[part];
    } else {
      // fallback: 字面量带点 key（如 admin.nav 内 "users.list" 字面量 key）。
      // 标准逐段 split('.') 解析会失败，尝试把剩余段合并为字面量 key 直接访问当前父对象。
      const hit = lookupLiteral(messages, key, vars);
      if (hit === key) warnMissingKey(key);
      return hit;
    }
  }
  if (typeof result !== "string") {
    warnMissingKey(key);
    return key;
  }
  if (vars) {
    return result.replace(/\{(\w+)\}/g, (_, name: string) =>
      String(vars[name] ?? `{${name}}`)
    );
  }
  return result;
}

/**
 * 字面量带点 key fallback：把 key 末尾多段合并为字面量 key 直接访问父对象。
 * 例如 admin.nav.users.list → 尝试 admin.nav["users.list"] / admin.nav.users["list"] 等。
 */
function lookupLiteral(
  messages: Messages,
  key: string,
  vars?: Record<string, string | number>
): string {
  const parts = key.split(".");
  for (let i = parts.length - 1; i > 0; i--) {
    const literal = parts.slice(i).join(".");
    const parentPath = parts.slice(0, i);
    let parent: unknown = messages;
    for (const p of parentPath) {
      if (parent && typeof parent === "object" && p in (parent as Record<string, unknown>)) {
        parent = (parent as Record<string, unknown>)[p];
      } else {
        parent = undefined;
        break;
      }
    }
    if (parent && typeof parent === "object" && literal in (parent as Record<string, unknown>)) {
      const v = (parent as Record<string, unknown>)[literal];
      if (typeof v === "string") {
        if (vars) {
          return v.replace(/\{(\w+)\}/g, (_, name: string) =>
            String(vars[name] ?? `{${name}}`)
          );
        }
        return v;
      }
    }
  }
  return key;
}

/**
 * 纯函数版 renderI18nMsg：不依赖 React Context（可在非组件代码里使用）。
 *
 * i18n 数据库化之前，字符串 fallback 与 i18n key 对象都会按 messages 字典查找；
 * 查不到时 fallback 到 i18n key 本身（便于排查未翻译项）。
 */
export function renderI18nMsg(
  messages: Messages,
  msg: I18nMsg | null | undefined,
  fallback = ""
): string {
  if (!msg) return fallback;
  if (typeof msg === "string") return msg;
  const params = (msg.params ?? {}) as Record<string, string | number>;
  const translated = lookup(messages, msg.key, params);
  // lookup 在 key 缺失时返回 key 字符串本身——这里为了不重复 key，再 fallback
  return translated === msg.key ? msg.key : translated;
}

export function I18nProvider({
  locale,
  messages,
  children,
}: {
  locale: Locale;
  messages: Messages;
  children: ReactNode;
}) {
  // apiFetch 的 ApiError.message 在 React 之外生成，需要拿到当前语言字典。
  // 仅浏览器端写入：服务端模块状态跨请求共享，写入会串语言。
  if (typeof window !== "undefined") {
    setErrorMessages(messages);
    setErrorLocale(locale);
  }
  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      messages,
      t: (key, vars) => lookup(messages, key, vars),
      renderMsg: (msg) => renderI18nMsg(messages, msg),
    }),
    [locale, messages]
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used within I18nProvider");
  }
  return ctx;
}

/**
 * useTimezone —— admin 后台兼容钩子
 *
 * 旧版 admin/profile 页面还在使用这个 hook；为遵守「不修改 admin 原有业务代码」
 * 的红线约束，保留导出，内部转发到 useEffectiveTimezone。
 *
 * 返回值字段对齐旧版 TimezoneContext（timezonePref / effectiveTimezone / browserTimezone / ready）。
 * 注意：旧版里 setTimezone 还会同步后端 profile，这里改为仅本地——
 * admin/profile 的 TimezoneSelect 会直接触发 fetchProfile / updateProfile，不需要 setTimezone 桥接。
 */
export function useTimezone() {
  const h = useEffectiveTimezone();
  return {
    /** 旧版语义：null = 自动（auto）/ IANA = 手动。
     *  新版 useEffectiveTimezone.userTz 是 string | null，null 即自动。
     *  为让旧 admin/profile 页面正常工作，这里统一为 "auto" / IANA 字符串。 */
    timezonePref: h.userTz ?? "auto",
    effectiveTimezone: h.tz,
    browserTimezone: h.browserTz,
    ready: h.ready,
    /** 仅为兼容旧签名占位；admin/profile 已改用 fetchProfile/updateProfile */
    setTimezone: (_tz: string) => {
      /* no-op */
    },
  };
}
