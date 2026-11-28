// 覆盖率统计（扁平键感知）：点号路径取值时，同时尝试把剩余路径作为字面量键名。
// 用法：node scripts/i18n-stats.mjs [locale ...]
import fs from "node:fs";
import path from "node:path";

const dir = path.join("i18n", "messages");
const read = (l) => JSON.parse(fs.readFileSync(path.join(dir, `${l}.json`), "utf8"));

function leaves(obj, prefix = "", acc = []) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) leaves(v, key, acc);
    else acc.push(key);
  }
  return acc;
}

// 扁平感知取值
function get(obj, dotted) {
  const parts = dotted.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length; i++) {
    const rest = parts.slice(i).join(".");
    if (cur && typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, rest)) return cur[rest];
    cur = cur && typeof cur === "object" ? cur[parts[i]] : undefined;
  }
  return undefined;
}

const zh = read("zh-cn");
const en = read("en-gb");
const keys = leaves(zh);

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const locales = args.length
  ? args
  : fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.replace(".json", ""));

console.log(`基线键数 ${keys.length}`);
for (const l of locales) {
  const d = read(l);
  let own = 0, sameAsEn = 0, empty = 0;
  for (const k of keys) {
    const v = get(d, k);
    const e = get(en, k);
    if (typeof v !== "string" || !v.trim()) { empty++; continue; }
    if (v === e) sameAsEn++;
    else own++;
  }
  const pct = ((own / keys.length) * 100).toFixed(1);
  console.log(`${l}\t自有 ${own}\t与en相同 ${sameAsEn}\t缺失 ${empty}\t自有率 ${pct}%`);
}

// admin 命名空间缺口明细
if (process.argv.includes("--admin")) {
  for (const l of locales) {
    const d = read(l);
    const miss = keys.filter((k) => k.startsWith("admin.") && (() => { const v = get(d, k); return typeof v !== "string" || !v.trim(); })());
    console.log(`\n== ${l} admin 缺口 ${miss.length}`);
    const mod = {};
    for (const k of miss) {
      const seg = k.split(".").slice(0, 2).join(".");
      mod[seg] = (mod[seg] || 0) + 1;
    }
    for (const [m, c] of Object.entries(mod).sort((a, b) => b[1] - a[1])) console.log(`  ${m}\t${c}`);
  }
}
