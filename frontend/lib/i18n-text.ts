import type { I18nText } from "@/types/api";

/**
 * 纯函数：按当前 locale 取多语言文本（自身 → zh-cn → 首个非空值）。
 * 放在普通 lib 中，服务端组件与客户端组件都能调用。
 */
export function pickI18n(text: I18nText | undefined, locale: string): string {
  if (!text) return "";
  return text[locale] || text["zh-cn"] || Object.values(text).find((v) => v?.trim()) || "";
}
