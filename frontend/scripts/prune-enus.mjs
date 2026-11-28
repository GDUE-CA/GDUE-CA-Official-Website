// 清理 en-us 中与 en-gb 完全相同的词条（en-us 只应保留区域差异项，其余依赖回退链）。
// 用法：node scripts/prune-enus.mjs [--dry-run]
import fs from "node:fs";
import path from "node:path";

const DIR = path.join("i18n", "messages");
const gb = JSON.parse(fs.readFileSync(path.join(DIR, "en-gb.json"), "utf8"));
const usPath = path.join(DIR, "en-us.json");
const us = JSON.parse(fs.readFileSync(usPath, "utf8"));
const dry = process.argv.includes("--dry-run");

let removed = 0;

function prune(node, ref) {
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (typeof v === "string") {
      if (!v.trim() || (typeof ref?.[k] === "string" && v === ref[k])) {
        delete node[k];
        removed++;
      }
    } else if (Array.isArray(v)) {
      // 数组整体相同则删除
      if (JSON.stringify(v) === JSON.stringify(ref?.[k])) {
        delete node[k];
        removed++;
      }
    } else if (v && typeof v === "object") {
      prune(v, ref?.[k]);
      if (Object.keys(v).length === 0) {
        delete node[k];
        removed++;
      }
    }
  }
}

prune(us, gb);
if (!dry) fs.writeFileSync(usPath, JSON.stringify(us, null, 2) + "\n", "utf8");
console.log(`[prune-enus] 移除 ${removed} 条与 en-gb 相同的词条${dry ? "（dry-run）" : ""}`);
