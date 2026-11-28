#!/usr/bin/env node
/**
 * i18n 词条质量校验（审计项 P1-01 / P2-16）
 *
 * 旧版只比较「key 集合」，空字符串照样通过。现在按有效覆盖判定：
 *  1. 硬错误（退出码 1）：某 key 沿回退链也取不到任何文案（页面会露 key / 空白）；
 *     locale 里出现基准 zh-cn 没有的多余 key；en-us 与 en-gb 存在完全相同的词条
 *     （说明区域化没做，改英文要改两处）。
 *  2. 覆盖率棘轮（退出码 1）：每个 locale 的「自有译文条数」不得低于基线
 *     （frontend/i18n/i18n-baseline.json）。翻译补齐后跑 `--write` 收紧基线，
 *     数字只允许往上走。
 *  3. 报告：打印每个 locale 的自有覆盖率与主要回退来源，便于排翻译优先级。
 *
 * 用法：node scripts/check-i18n-keys.mjs [--write] [--quiet]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MESSAGES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "i18n", "messages");
const BASELINE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "i18n", "i18n-baseline.json");
const BASE_LOCALE = "zh-cn";

/** 与 lib/i18n.ts 的 localeFallbackMap / terminalFallback 保持一致 */
const FALLBACK = {
  "zh-mo": "zh-hk",
  "en-us": "en-gb",
};
const EAST_ASIA = new Set(["zh-cn", "zh-hk", "zh-mo", "zh-tw", "ja-jp", "ko-kr"]);

const args = new Set(process.argv.slice(2));
const WRITE = args.has("--write");
const QUIET = args.has("--quiet");
const DEDUPE = args.has("--dedupe");

/** 递归收集叶子 {点号路径: 字符串值}（扁平点号 key 与嵌套等价） */
function flatten(obj, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, key, out);
    // 数组类词条（条款/隐私条目）按整体比较，避免漏判重复
    else out.set(key, typeof v === "string" ? v : JSON.stringify(v));
  }
  return out;
}

function chainOf(loc) {
  const chain = [loc];
  let cur = loc;
  while (FALLBACK[cur]) {
    cur = FALLBACK[cur];
    chain.push(cur);
  }
  chain.push(EAST_ASIA.has(loc) ? "zh-cn" : "en-gb");
  return [...new Set(chain)];
}

const files = fs.readdirSync(MESSAGES_DIR).filter((f) => f.endsWith(".json"));

/** 语言白名单（与 scripts/generate-locales.mjs、lib/i18n.ts 的 LOCALE_LIST 一致，13 门锁死） */
const LOCKED_LOCALES = [
  "zh-cn", "zh-hk", "zh-mo", "zh-tw", "ja-jp", "ko-kr",
  "de-de", "en-gb", "en-us", "es-es", "fr-fr", "it-it", "pt-pt",
];
const foundLocales = files.map((f) => f.replace(/\.json$/, ""));
const extraLocales = foundLocales.filter((l) => !LOCKED_LOCALES.includes(l));
const missingLocales = LOCKED_LOCALES.filter((l) => !foundLocales.includes(l));
const lockedErrors = [];
if (extraLocales.length) {
  lockedErrors.push(`白名单外多余语言文件 ${extraLocales.length} 个（${extraLocales.join(", ")}），请删除`);
}
if (missingLocales.length) {
  lockedErrors.push(`白名单缺失语言文件 ${missingLocales.length} 个（${missingLocales.join(", ")}），请补齐`);
}
const dicts = new Map();
for (const f of files) {
  const loc = f.replace(/\.json$/, "");
  dicts.set(loc, flatten(JSON.parse(fs.readFileSync(path.join(MESSAGES_DIR, f), "utf8"))));
}

if (DEDUPE && dicts.has("en-us") && dicts.has("en-gb")) {
  const gb = dicts.get("en-gb");
  const usPath = path.join(MESSAGES_DIR, "en-us.json");
  const prune = (node, prefix = "") => {
    for (const [k, v] of Object.entries(node)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === "object" && !Array.isArray(v)) prune(v, key);
      else if (typeof v === "string") {
        if (!v.trim() || gb.get(key) === v) delete node[k];
      } else if (gb.get(key) === JSON.stringify(v)) delete node[k];
    }
    return node;
  };
  const deduped = prune(JSON.parse(fs.readFileSync(usPath, "utf8")));
  fs.writeFileSync(usPath, JSON.stringify(deduped, null, 2) + "\n", "utf8");
  dicts.set("en-us", flatten(deduped));
  if (!QUIET) console.log("[i18n-check] en-us 已去重：仅保留与 en-gb 有差异的词条");
}

const base = dicts.get(BASE_LOCALE);
if (!base) {
  console.error(`[i18n-check] 缺少基准语言文件 ${BASE_LOCALE}.json`);
  process.exit(1);
}

const errors = [];
const coverage = {};
errors.push(...lockedErrors);

for (const [loc, dict] of dicts) {
  if (loc === BASE_LOCALE) {
    coverage[loc] = { own: base.size, total: base.size, fallbackFrom: {} };
    continue;
  }
  // 多余 key（相对基准）：多为废弃残留，必须清掉
  const extra = [...dict.keys()].filter((k) => !base.has(k));
  if (extra.length) {
    errors.push(`${loc}: 相对 ${BASE_LOCALE} 多出 ${extra.length} 个 key，如 ${extra.slice(0, 3).join(", ")}`);
  }

  const chain = chainOf(loc);
  const own = [];
  const fallbackFrom = {};
  const missing = [];

  for (const key of base.keys()) {
    const ownValue = dict.get(key);
    if (ownValue && ownValue.trim()) {
      own.push(key);
      continue;
    }
    let resolved = null;
    for (const alt of chain.slice(1)) {
      const v = dicts.get(alt)?.get(key);
      if (v && v.trim()) {
        resolved = { from: alt, value: v };
        break;
      }
    }
    if (!resolved) missing.push(key);
    else fallbackFrom[resolved.from] = (fallbackFrom[resolved.from] ?? 0) + 1;
  }

  if (missing.length) {
    errors.push(`${loc}: ${missing.length} 个 key 沿回退链也取不到文案（如 ${missing.slice(0, 3).join(", ")}）`);
  }
  coverage[loc] = { own: own.length, total: base.size, fallbackFrom };
}

/* en-us 不得与 en-gb 有大段重复：完全相同的词条应交由回退链继承 */
if (dicts.has("en-us") && dicts.has("en-gb")) {
  const enUs = dicts.get("en-us");
  const enGb = dicts.get("en-gb");
  const dup = [];
  for (const [k, v] of enUs) {
    if (v && v.trim() && enGb.get(k) === v) dup.push(k);
  }
  if (dup.length) {
    errors.push(`en-us: 有 ${dup.length} 条与 en-gb 完全相同（应删除并依赖回退链，如 ${dup.slice(0, 3).join(", ")}）`);
  }
}

/* 覆盖率棘轮 */
const floors = {};
for (const [loc, c] of Object.entries(coverage)) floors[loc] = c.own;

if (WRITE) {
  fs.writeFileSync(
    BASELINE,
    JSON.stringify({ generatedAt: new Date().toISOString().slice(0, 10), minOwn: floors }, null, 2) + "\n",
    "utf8",
  );
  console.log(`[i18n-check] 基线已写入 ${path.relative(process.cwd(), BASELINE)}`);
}

if (fs.existsSync(BASELINE) && !WRITE) {
  const baseline = JSON.parse(fs.readFileSync(BASELINE, "utf8")).minOwn ?? {};
  for (const [loc, c] of Object.entries(coverage)) {
    const floor = baseline[loc];
    if (typeof floor === "number" && c.own < floor) {
      errors.push(`${loc}: 自有译文从 ${floor} 降到 ${c.own}（回退链覆盖会变差）`);
    }
  }
}

if (!QUIET) {
  const rows = Object.entries(coverage)
    .sort((a, b) => a[1].own / a[1].total - b[1].own / b[1].total)
    .map(([loc, c]) => {
      const pct = Math.round((c.own / c.total) * 1000) / 10;
      const fb = Object.entries(c.fallbackFrom)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(([from, n]) => `${from}:${n}`)
        .join(" ");
      return `${loc.padEnd(6)} ${String(pct).padStart(5)}%  (${c.own}/${c.total})${fb ? "  回退→ " + fb : ""}`;
    });
  console.log("[i18n-check] 自有译文覆盖率：");
  console.log(rows.map((r) => "  " + r).join("\n"));
}

if (errors.length) {
  console.error(`[i18n-check] 失败 ${errors.length} 项：`);
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}
if (!QUIET) console.log(`[i18n-check] OK：${files.length} 个语言文件通过质量校验`);
