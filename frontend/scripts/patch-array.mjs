// 写入对象数组型词条（merge-batch.mjs 只支持字符串数组）。
// 用法：node scripts/patch-array.mjs <batch.json>
// batch.json: { locale, arrays: { "terms.items": [ {title, content}, ... ] } }
// 校验：数组长度必须与 zh-cn 基线一致；只覆盖长度一致且元素形状相同的数组。
import fs from "node:fs";
import path from "node:path";

const file = process.argv[2];
if (!file) {
  console.error("用法：node scripts/patch-array.mjs <batch.json>");
  process.exit(1);
}
const batch = JSON.parse(fs.readFileSync(file, "utf8"));
const DIR = path.join("i18n", "messages");
const base = JSON.parse(fs.readFileSync(path.join(DIR, "zh-cn.json"), "utf8"));
const targetPath = path.join(DIR, `${batch.locale}.json`);
const data = JSON.parse(fs.readFileSync(targetPath, "utf8"));

const get = (obj, dotted) =>
  dotted.split(".").reduce((c, s) => (c && typeof c === "object" ? c[s] : undefined), obj);

const set = (obj, dotted, value) => {
  const segs = dotted.split(".");
  let cur = obj;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!cur[segs[i]] || typeof cur[segs[i]] !== "object") cur[segs[i]] = {};
    cur = cur[segs[i]];
  }
  cur[segs[segs.length - 1]] = value;
};

let ok = 0;
const failed = [];
for (const [dotted, arr] of Object.entries(batch.arrays)) {
  const baseArr = get(base, dotted);
  if (!Array.isArray(baseArr)) {
    failed.push(`${dotted}: 基线中不存在或不是数组`);
    continue;
  }
  if (arr.length !== baseArr.length) {
    failed.push(`${dotted}: 长度 ${arr.length} ≠ 基线 ${baseArr.length}`);
    continue;
  }
  const shapeMismatch = arr.some((el, i) => {
    const b = baseArr[i];
    const keys = Object.keys(b).sort().join(",");
    return (
      typeof el !== "object" ||
      el === null ||
      Object.keys(el).sort().join(",") !== keys
    );
  });
  if (shapeMismatch) {
    failed.push(`${dotted}: 元素字段与基线不一致`);
    continue;
  }
  set(data, dotted, arr);
  ok++;
}

if (failed.length) {
  console.error("[patch-array] 失败：" + failed.join("; "));
  process.exit(1);
}
fs.writeFileSync(targetPath, JSON.stringify(data, null, 2) + "\n", "utf8");
console.log(`[patch-array] ${batch.locale}：写入 ${ok} 个对象数组`);
