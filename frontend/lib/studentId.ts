/**
 * 学号前端规整 / student-ID normalization (client side)
 *
 * 与后端 app/utils/student_id.py 的 normalize 保持同一口径：
 *   全角数字 → 半角、去空白与常见分隔符。
 * 前端只做"输入体验"与"提交前规整"，格式/年份的最终判定仍在后端。
 */

const FULLWIDTH_DIGITS = /[０-９]/g;
const SEPARATORS = /[\s\-_'’]/g;

/** 规整学号：全角转半角、去分隔符。非法字符原样保留，交由格式校验拒绝。 */
export function normalizeStudentId(raw: string): string {
  return raw
    .replace(FULLWIDTH_DIGITS, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(SEPARATORS, "");
}

/** 11 位半角数字（不做年份区间判断，那是后端业务策略）。 */
export function isStudentIdFormat(raw: string): boolean {
  return /^\d{11}$/.test(normalizeStudentId(raw));
}
