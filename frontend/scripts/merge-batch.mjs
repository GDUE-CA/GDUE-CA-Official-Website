#!/usr/bin/env node
/**
 * 合并翻译批次到 messages/*.json
 *
 * 批次文件格式：{ "locale": "it-it", "batch": "01-nav-common", "entries": { "nav.home": "Home", ... } }
 * 规则：
 *  - 只填空缺（目标 key 当前为空串/缺失才写入），绝不覆盖已有译文；
 *  - 支持点号路径写入嵌套 JSON；
 *  - 占位符 {name} 必须与 zh-cn 源一致，不一致直接报错；
 *  - 批次里出现 zh-cn 基线没有的 key 直接报错（防止写脏 key）。
 *
 * 用法：node scripts/merge-batch.mjs <batch.json> [--dry-run]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(root, "i18n", "messages");

const batchPath = process.argv[2];
if (!batchPath) {
  console.error("用法：node scripts/merge-batch.mjs <batch.json> [--dry-run]");
  process.exit(1);
}
const dryRun = process.argv.includes("--dry-run");
// --replace-en：把"当前值仍等于 en-gb 原文（即未真正翻译的英文占位）"也视为待填
const replaceEn = process.argv.includes("--replace-en");

const batch = JSON.parse(fs.readFileSync(batchPath, "utf8"));
const { locale, entries } = batch;
if (!locale || !entries) {
  console.error("批次文件缺少 locale 或 entries");
  process.exit(1);
}

const base = JSON.parse(fs.readFileSync(path.join(DIR, "zh-cn.json"), "utf8"));
const en = JSON.parse(fs.readFileSync(path.join(DIR, "en-gb.json"), "utf8"));
const targetPath = path.join(DIR, `${locale}.json`);
const target = JSON.parse(fs.readFileSync(targetPath, "utf8"));

const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** 读点号路径 */
function getPath(obj, key) {
  return key.split(".").reduce((cur, seg) => (cur && typeof cur === "object" ? cur[seg] : undefined), obj);
}
/** 写点号路径（父级不存在则创建） */
function setPath(obj, key, value) {
  const segs = key.split(".");
  let cur = obj;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!cur[segs[i]] || typeof cur[segs[i]] !== "object") cur[segs[i]] = {};
    cur = cur[segs[i]];
  }
  cur[segs[segs.length - 1]] = value;
}

const errors = [];
let filled = 0;
let skipped = 0;

for (const [key, value] of Object.entries(entries)) {
  const baseValue = getPath(base, key);

  // 数组型词条（如 friends.rules 的列表项）：要求同长度、逐项占位符一致
  if (Array.isArray(baseValue)) {
    if (!Array.isArray(value) || value.length !== baseValue.length) {
      errors.push(`数组长度/类型不一致：${key}（基线 ${baseValue.length} 项）`);
      continue;
    }
    let bad = false;
    for (let i = 0; i < baseValue.length; i++) {
      const ph = placeholders(baseValue[i]).join(",");
      if (typeof value[i] !== "string" || ph !== placeholders(value[i]).join(",")) {
        errors.push(`数组项占位符不一致：${key}[${i}]（基线 ${ph || "无"}）`);
        bad = true;
      }
    }
    if (bad) continue;
    const existingArr = getPath(target, key);
    if (Array.isArray(existingArr) && existingArr.filter((s) => String(s).trim()).length === baseValue.length) {
      skipped++;
      continue;
    }
    setPath(target, key, value);
    filled++;
    continue;
  }

  if (typeof baseValue !== "string") {
    errors.push(`key 不在 zh-cn 基线：${key}`);
    continue;
  }
  const ph = placeholders(baseValue).join(",");
  if (ph !== placeholders(value).join(",")) {
    errors.push(`占位符不一致：${key}（基线 ${ph || "无"} / 译文 ${placeholders(value).join(",") || "无"}）`);
    continue;
  }
  const existing = getPath(target, key);
  if (typeof existing === "string" && existing.trim()) {
    const isEnPlaceholder = replaceEn && existing === getPath(en, key);
    if (!isEnPlaceholder) {
      skipped++;
      continue;
    }
  }
  setPath(target, key, value);
  filled++;
}

console.log(`[merge-batch] ${locale} / ${batch.batch ?? "未命名"}：填充 ${filled} 条，跳过已存在 ${skipped} 条`);
if (errors.length) {
  console.error(`[merge-batch] 失败 ${errors.length} 项：`);
  for (const e of errors.slice(0, 20)) console.error("  - " + e);
  process.exit(1);
}
if (!dryRun && filled > 0) {
  fs.writeFileSync(targetPath, JSON.stringify(target, null, 2) + "\n", "utf8");
  console.log(`[merge-batch] 已写入 ${path.basename(targetPath)}`);
}
