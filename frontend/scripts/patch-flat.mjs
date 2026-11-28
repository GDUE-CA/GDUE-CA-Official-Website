// 写入扁平点号键的辅助脚本：
// 某些历史词条在 JSON 里表现为「一层对象 + 内部带点号键名」（如 admin.nav["users.list"]），
// merge-batch.mjs 的点号路径无法触达，故单独处理。
// 用法：node scripts/patch-flat.mjs <batch.json>
// batch.json: { locale, entries: { "admin.nav.users.list": "…", ... } }
import fs from "node:fs";
import path from "node:path";

const file = process.argv[2];
if (!file) {
  console.error("用法：node scripts/patch-flat.mjs <batch.json>");
  process.exit(1);
}
const batch = JSON.parse(fs.readFileSync(file, "utf8"));
const locale = batch.locale;
const messagesPath = path.join("i18n", "messages", `${locale}.json`);
const data = JSON.parse(fs.readFileSync(messagesPath, "utf8"));

const FLAT_PREFIXES = ["admin.nav."];

function hasFlatKey(obj, dotted) {
  const parts = dotted.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length; i++) {
    const rest = parts.slice(i).join(".");
    if (cur && typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, rest)) {
      return true;
    }
    cur = cur && typeof cur === "object" ? cur[parts[i]] : undefined;
  }
  return false;
}

let written = 0;
const skipped = [];
for (const [dotted, value] of Object.entries(batch.entries)) {
  if (typeof value !== "string" || !value.trim()) {
    skipped.push(`${dotted} (空值)`);
    continue;
  }
  const flatPrefix = FLAT_PREFIXES.find((p) => dotted.startsWith(p));
  const parts = dotted.split(".");
  if (flatPrefix) {
    const rootParts = flatPrefix.replace(/\.$/, "").split(".");
    const rest = parts.slice(rootParts.length).join(".");
    let root = data;
    for (const p of rootParts) {
      if (!root[p] || typeof root[p] !== "object") root[p] = {};
      root = root[p];
    }
    // 已存在同名键（无论扁平还是嵌套）则跳过，避免覆盖既有译文
    if (Object.prototype.hasOwnProperty.call(root, rest)) {
      skipped.push(`${dotted} (已存在)`);
      continue;
    }
    root[rest] = value;
    written++;
    continue;
  }
  // 普通嵌套路径
  const segs = parts;
  let cur = data;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!cur[segs[i]] || typeof cur[segs[i]] !== "object") cur[segs[i]] = {};
    cur = cur[segs[i]];
  }
  const last = segs[segs.length - 1];
  if (Object.prototype.hasOwnProperty.call(cur, last)) {
    skipped.push(`${dotted} (已存在)`);
    continue;
  }
  cur[last] = value;
  written++;
}

fs.writeFileSync(messagesPath, JSON.stringify(data, null, 2) + "\n", "utf8");
console.log(`[patch-flat] ${locale}：写入 ${written} 条，跳过 ${skipped.length} 条`);
if (skipped.length) console.log(skipped.slice(0, 10).join("\n"));
