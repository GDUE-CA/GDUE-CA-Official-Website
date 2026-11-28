/**
 * 手机号规则单一真源测试（审计项 P2-11）
 *
 * 直接读生成的 JSON（不经过 @/ 别名），验证：
 *  1. 每个区号的正则能编译；
 *  2. 典型合法/非法号码判定符合预期；
 *  3. 24 个区号与后端导出的条数一致（少了说明生成脚本没跑）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const generated = JSON.parse(
  fs.readFileSync(path.join(ROOT, "lib", "data", "phone-rules.generated.json"), "utf8"),
);
const byCc = new Map(generated.rules.map((r) => [r.cc, new RegExp(r.pattern)]));

const CASES = [
  ["+86", "13800138000", true],
  ["+86", "12800138000", false],
  ["+86", "1380013800", false],
  ["+852", "51234567", true],
  ["+852", "41234567", false],
  ["+853", "66123456", true],
  ["+886", "912345678", true],
  ["+44", "7911123456", true],
  ["+44", "791112345", false],
  ["+1", "2025550123", true],
  ["+1", "1025550123", false],
  ["+81", "9012345678", true],
  ["+82", "1012345678", true],
  ["+65", "81234567", true],
  ["+61", "412345678", true],
];

test("区号规则全部可编译且覆盖 24 个国家/地区", () => {
  assert.equal(byCc.size, 24);
  for (const [cc, re] of byCc) {
    assert.ok(re instanceof RegExp, `${cc} 不是合法正则`);
  }
});

test("合法与非法号码判定与后端口径一致", () => {
  for (const [cc, number, expected] of CASES) {
    const re = byCc.get(cc);
    assert.ok(re, `缺少区号 ${cc}`);
    assert.equal(re.test(number), expected, `${cc} ${number}`);
  }
});

test("每条规则都带 ISO 国家码（供 Intl.DisplayNames 生成本地化国名）", () => {
  for (const r of generated.rules) {
    assert.match(r.iso, /^[A-Z]{2}$/, `${r.cc} 的 ISO 码异常`);
  }
});
