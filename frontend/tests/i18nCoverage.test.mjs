/**
 * i18n 词条质量测试（审计项 P1-01 / P2-16）
 *
 * 与 scripts/check-i18n-keys.mjs 同口径，但放在单元测试里，
 * 保证 `pnpm test` 就能发现「空词条回退 / 多余 key / en-us 重复」。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "i18n", "messages");

function flatten(obj, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, key, out);
    else out.set(key, typeof v === "string" ? v : JSON.stringify(v));
  }
  return out;
}

function load(locale) {
  return flatten(JSON.parse(fs.readFileSync(path.join(DIR, `${locale}.json`), "utf8")));
}

const base = load("zh-cn");

/** 语言白名单（与 lib/i18n.ts 的 LOCALE_LIST、scripts/generate-locales.mjs 同源，13 门锁死） */
const LOCKED_LOCALES = [
  "zh-cn", "zh-hk", "zh-mo", "zh-tw", "ja-jp", "ko-kr",
  "de-de", "en-gb", "en-us", "es-es", "fr-fr", "it-it", "pt-pt",
];

test("语言文件集合严格等于 13 门白名单（不多不少）", () => {
  const found = fs.readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
  assert.equal(found.length, 13, `语言文件应为 13 个，当前 ${found.length} 个`);
  const extra = found.filter((l) => !LOCKED_LOCALES.includes(l));
  const missing = LOCKED_LOCALES.filter((l) => !found.includes(l));
  assert.deepEqual(extra, [], `白名单外多余语言：${extra.join(", ")}`);
  assert.deepEqual(missing, [], `白名单缺失语言：${missing.join(", ")}`);
});

test("13 个语言文件都存在且 key 是基准的子集", () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".json"));
  assert.equal(files.length, 13);
  for (const f of files) {
    const loc = f.replace(/\.json$/, "");
    const dict = load(loc);
    const extra = [...dict.keys()].filter((k) => !base.has(k));
    assert.equal(extra.length, 0, `${loc} 有 ${extra.length} 个基准里不存在的 key`);
  }
});

test("繁体三语种不再是空壳（自有译文 100%）", () => {
  for (const loc of ["zh-tw", "zh-hk", "zh-mo"]) {
    const dict = load(loc);
    const empty = [...dict.entries()].filter(([, v]) => !String(v).trim()).length;
    assert.equal(empty, 0, `${loc} 仍有 ${empty} 条空词条`);
    assert.ok(dict.size >= 2800, `${loc} 词条数偏少：${dict.size}`);
  }
});

test("en-us 只保留与 en-gb 有差异的词条，不再整份复制", () => {
  const gb = load("en-gb");
  const us = load("en-us");
  const dup = [...us.entries()].filter(([k, v]) => String(v).trim() && gb.get(k) === v);
  assert.equal(dup.length, 0, `en-us 仍有 ${dup.length} 条与 en-gb 完全相同`);
  assert.ok(us.size < 200, `en-us 应只保留区域差异词条，当前 ${us.size} 条`);
});

test("每个 key 在全部回退链上都能取到文案（不会露出 key）", () => {
  const fallback = { "zh-mo": "zh-hk", "en-us": "en-gb" };
  const eastAsia = new Set(["zh-cn", "zh-hk", "zh-mo", "zh-tw", "ja-jp", "ko-kr"]);
  const dicts = new Map(
    fs
      .readdirSync(DIR)
      .filter((f) => f.endsWith(".json"))
      .map((f) => [f.replace(/\.json$/, ""), load(f.replace(/\.json$/, ""))]),
  );
  const unresolvable = [];
  for (const [loc, dict] of dicts) {
    for (const key of base.keys()) {
      if (String(dict.get(key) ?? "").trim()) continue;
      let cur = loc;
      let found = false;
      while (fallback[cur]) {
        cur = fallback[cur];
        if (String(dicts.get(cur)?.get(key) ?? "").trim()) {
          found = true;
          break;
        }
      }
      const terminal = eastAsia.has(loc) ? "zh-cn" : "en-gb";
      if (!found && String(dicts.get(terminal)?.get(key) ?? "").trim()) found = true;
      if (!found) unresolvable.push(`${loc}:${key}`);
    }
  }
  assert.equal(unresolvable.length, 0, `有 ${unresolvable.length} 条取不到文案：${unresolvable.slice(0, 3)}`);
});
