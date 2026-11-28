#!/usr/bin/env node
/**
 * 扫描 i18n/messages/*..json 生成 lib/i18n/locales.generated.ts。
 * 由 predev / prebuild 显式调用；next.config.ts 只读扫描结果，不再有写盘副作用。
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const messagesDir = path.join(root, "i18n", "messages");
const output = path.join(root, "lib", "i18n", "locales.generated.ts");

/**
 * 语言白名单（V0.6.1 需求1 定稿，13 门，禁止增删）。
 * 这里是硬锁：多一个或少一个 json 都会让脚本失败，而不是被静默写进 locales。
 * 顺序即规范顺序：东亚（简中→港→澳→台→日→韩）、欧美（按语言代码字母序）。
 */
const LOCKED_LOCALES = [
  "zh-cn",
  "zh-hk",
  "zh-mo",
  "zh-tw",
  "ja-jp",
  "ko-kr",
  "de-de",
  "en-gb",
  "en-us",
  "es-es",
  "fr-fr",
  "it-it",
  "pt-pt",
];

const ids = fs
  .readdirSync(messagesDir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""));

const extra = ids.filter((l) => !LOCKED_LOCALES.includes(l));
const missing = LOCKED_LOCALES.filter((l) => !ids.includes(l));
if (extra.length || missing.length) {
  if (extra.length) {
    console.error(
      `[generate-locales] 发现白名单外的语言文件：${extra.join(", ")}\n` +
        `  语言白名单已锁定为 13 门，请删除 i18n/messages/ 下这些多余文件。`
    );
  }
  if (missing.length) {
    console.error(
      `[generate-locales] 缺少白名单内的语言文件：${missing.join(", ")}\n` +
        `  13 门语言必须齐全，请补齐 i18n/messages/ 下的 json 文件。`
    );
  }
  process.exit(1);
}

const locales = LOCKED_LOCALES;

const list = locales.map((l) => `  ${JSON.stringify(l)},`).join("\n");
const loaders = locales
  .map(
    (l) =>
      `  ${JSON.stringify(l)}: () => import("@/i18n/messages/${l}.json").then((m) => m.default),`
  )
  .join("\n");
const content = `/**
 * AUTO-GENERATED FILE — 请勿手改
 * 由 scripts/generate-locales.mjs 扫描 i18n/messages/*.json 生成（predev / prebuild）。
 */
export const locales = [
${list}
] as const;

export type Locale = (typeof locales)[number];

/** 字典动态加载器（键与 locales 一一对应；打包器需要字面量 import 路径） */
export const dictionaryLoaders = {
${loaders}
} as const;
`;

if (!fs.existsSync(output) || fs.readFileSync(output, "utf8") !== content) {
  fs.writeFileSync(output, content, "utf8");
  console.log(`已生成 ${output}（${locales.length} 个语言）`);
}
