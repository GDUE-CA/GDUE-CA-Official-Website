// 写入 admin.nav 内的扁平点号字面量键（如 admin.nav 下的 "users.list"）。
// 用法：node scripts/patch-nav.mjs <batch.json>
// batch.json: { locale, entries: { "admin.nav.users.list": "..." } }
import fs from "node:fs";
import path from "node:path";

const file = process.argv[2];
if (!file) {
  console.error("用法：node scripts/patch-nav.mjs <batch.json>");
  process.exit(1);
}
const batch = JSON.parse(fs.readFileSync(file, "utf8"));
const DIR = path.join("i18n", "messages");
const targetPath = path.join(DIR, `${batch.locale}.json`);
const target = JSON.parse(fs.readFileSync(targetPath, "utf8"));
const base = JSON.parse(fs.readFileSync(path.join(DIR, "zh-cn.json"), "utf8"));

const PREFIX = "admin.nav.";
const targetNav = target?.admin?.nav;
const baseNav = base?.admin?.nav;
if (!targetNav || typeof targetNav !== "object") {
  console.error("目标文件缺少 admin.nav 对象");
  process.exit(1);
}
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
let written = 0;
const errors = [];
for (const [key, value] of Object.entries(batch.entries)) {
  if (!key.startsWith(PREFIX)) {
    errors.push(`${key}: 必须以 ${PREFIX} 开头`);
    continue;
  }
  const literal = key.slice(PREFIX.length);
  if (!Object.prototype.hasOwnProperty.call(baseNav, literal)) {
    errors.push(`${key}: zh-cn 基线中 admin.nav 不存在字面量键 ${literal}`);
    continue;
  }
  if (typeof baseNav[literal] === "string") {
    const ph = placeholders(baseNav[literal]).join(",");
    if (ph !== placeholders(value).join(",")) {
      errors.push(`${key}: 占位符不一致（基线 ${ph || "无"}）`);
      continue;
    }
  }
  targetNav[literal] = value;
  written++;
}
if (errors.length) {
  console.error("[patch-nav] 失败：" + errors.join("; "));
  process.exit(1);
}
fs.writeFileSync(targetPath, JSON.stringify(target, null, 2) + "\n", "utf8");
console.log(`[patch-nav] ${batch.locale}：写入 ${written} 条`);
