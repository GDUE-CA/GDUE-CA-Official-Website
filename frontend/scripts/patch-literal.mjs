// 写入"对象内字面量键名"型词条（如 sq 下的 "sq.first_pet"）。
// 用法：node scripts/patch-literal.mjs <batch.json>
// batch.json: { locale, entries: { "sq.first_pet": "..." } }
// 规则：若点号路径直接取值失败，则把第一段作为父对象，剩余整段作为字面量键名写入；
//      仅在父对象内已存在该字面量键、或该 key 确实存在于 zh-cn 扁平视图时才允许写入。
import fs from "node:fs";
import path from "node:path";

const file = process.argv[2];
if (!file) {
  console.error("用法：node scripts/patch-literal.mjs <batch.json>");
  process.exit(1);
}
const batch = JSON.parse(fs.readFileSync(file, "utf8"));
const DIR = path.join("i18n", "messages");
const targetPath = path.join(DIR, `${batch.locale}.json`);
const target = JSON.parse(fs.readFileSync(targetPath, "utf8"));
const base = JSON.parse(fs.readFileSync(path.join(DIR, "zh-cn.json"), "utf8"));

const flat = (o, p = "", out = {}) => {
  for (const [k, v] of Object.entries(o)) {
    const key = p ? `${p}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flat(v, key, out);
    else out[key] = v;
  }
  return out;
};
const baseFlat = flat(base);

const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
let written = 0;
const errors = [];

for (const [key, value] of Object.entries(batch.entries)) {
  const segs = key.split(".");
  const parent = segs[0];
  const rest = segs.slice(1).join(".");
  const parentObj = target[parent];
  if (!parentObj || typeof parentObj !== "object") {
    errors.push(`${key}: 目标文件缺少父对象 ${parent}`);
    continue;
  }
  // 父对象内字面量键名可能是整串（如 sq 下的 "sq.first_pet"），也可能是去掉第一段后的串
  const literalKey = Object.prototype.hasOwnProperty.call(parentObj, key)
    ? key
    : Object.prototype.hasOwnProperty.call(parentObj, rest)
      ? rest
      : null;
  if (!literalKey) {
    errors.push(`${key}: 父对象 ${parent} 内不存在字面量键 ${key} / ${rest}`);
    continue;
  }
  // zh-cn 里的结构与本文件一致：父对象内是带前缀的字面量键名，扁平视图即 "sq.sq.first_pet"
  const baseFlatKey = `${parent}.${literalKey}`;
  const baseKeyPresent = Object.prototype.hasOwnProperty.call(baseFlat, baseFlatKey);
  if (!baseKeyPresent) {
    errors.push(`${key}: zh-cn 基线中无此键（${baseFlatKey}），拒绝写入`);
    continue;
  }
  if (typeof baseFlat[baseFlatKey] === "string") {
    const ph = placeholders(baseFlat[baseFlatKey]).join(",");
    if (ph !== placeholders(value).join(",")) {
      errors.push(`${key}: 占位符不一致（基线 ${ph || "无"}）`);
      continue;
    }
  }
  parentObj[literalKey] = value;
  written++;
}

if (errors.length) {
  console.error("[patch-literal] 失败：" + errors.join("; "));
  process.exit(1);
}
fs.writeFileSync(targetPath, JSON.stringify(target, null, 2) + "\n", "utf8");
console.log(`[patch-literal] ${batch.locale}：写入 ${written} 条`);
