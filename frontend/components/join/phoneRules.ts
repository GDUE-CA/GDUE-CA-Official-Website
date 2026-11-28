/**
 * 国际区号 + 本地手机号规则（审计项 P2-11：单一真源）
 *
 * 正则来自后端 `app/schemas/register.py::_PHONE_RULES`，由
 * `backend/scripts/export_phone_rules.py` 生成到
 * `lib/data/phone-rules.generated.json`，CI 会校验两端一致。
 * 前端只负责「输入体验」的即时提示，最终判定仍在后端。
 */
import generated from "@/lib/data/phone-rules.generated.json";

interface GeneratedRule {
  cc: string;
  iso: string;
  pattern: string;
}

export const PHONE_RULES: Record<string, RegExp> = Object.fromEntries(
  (generated.rules as GeneratedRule[]).map((r) => [r.cc, new RegExp(r.pattern)]),
);

/**
 * 区号下拉选项：国家名按当前界面语言由 Intl.DisplayNames 生成，
 * 不再硬编码「中国大陆 +86」这类中文标签（审计项 P2-14 同类修正）。
 */
export function countryOptions(locale: string): { value: string; label: string }[] {
  let display: Intl.DisplayNames | null = null;
  try {
    display = new Intl.DisplayNames([locale], { type: "region" });
  } catch {
    display = null;
  }
  return (generated.rules as GeneratedRule[]).map((r) => ({
    value: r.cc,
    label: `${display?.of(r.iso) ?? r.iso} ${r.cc}`,
  }));
}
