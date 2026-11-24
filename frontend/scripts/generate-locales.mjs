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

const ids = fs
  .readdirSync(messagesDir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""));
const rest = ids.filter((l) => l !== "zh-cn").sort((a, b) => (a < b ? -1 : 1));
const locales = ["zh-cn", ...rest];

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
