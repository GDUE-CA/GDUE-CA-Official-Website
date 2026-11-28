// 通用“对象内字面量点号键”写入：自动在任意层级定位父对象。
// 用法：node scripts/patch-literal-any.mjs <batch.json>
// batch.json: { locale, entries: { "admin.sysdata.tab.college": "..." } }
import fs from "node:fs";
import path from "node:path";

const file = process.argv[2];
if (!file) {
  console.error("用法：node scripts/patch-literal-any.mjs <batch.json>");
  process.exit(1);
}
const batch = JSON.parse(fs.readFileSync(file, "utf8"));
const DIR = path.join("i18n", "messages");
const targetPath = path.join(DIR, `${batch.locale}.json`);
const target = JSON.parse(fs.readFileSync(targetPath, "utf8"));
const base = JSON.parse(fs.readFileSync(path.join(DIR, "zh-cn.json"), "utf8"));

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
// 返回 [父对象, 字面量键] 或 null
function locate(root, key) {
  let obj = root;
  let rest = key;
  const segs = key.split(".");
  for (let i = 0; i < segs.length; i++) {
    if (Object.prototype.hasOwnProperty.call(obj, rest)) return [obj, rest];
    const seg = segs[i];
    rest = segs.slice(i + 1).join(".");
    if (!isObj(obj[seg])) return null;
    obj = obj[seg];
  }
  return null;
}
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
let written = 0;
const errors = [];
for (const [key, value] of Object.entries(batch.entries)) {
  const b = locate(base, key);
  if (!b) {
    errors.push(`${key}: zh-cn 基线中找不到该键`);
    continue;
  }
  const t = locate(target, key);
  if (!t) {
    errors.push(`${key}: 目标文件缺少对应父对象或字面量键`);
    continue;
  }
  if (typeof b[0][b[1]] === "string") {
    const ph = placeholders(b[0][b[1]]).join(",");
    if (ph !== placeholders(value).join(",")) {
      errors.push(`${key}: 占位符不一致（基线 ${ph || "无"}）`);
      continue;
    }
  }
  t[0][t[1]] = value;
  written++;
}
if (errors.length) {
  console.error("[patch-literal-any] 失败：" + errors.join("; "));
  process.exit(1);
}
fs.writeFileSync(targetPath, JSON.stringify(target, null, 2) + "\n", "utf8");
console.log(`[patch-literal-any] ${batch.locale}：写入 ${written} 条`);
