# i18n 当前状态与补齐操作

> 核对日期：2026-11-29。规范与术语以 [I18N_GUIDELINES.md](I18N_GUIDELINES.md) 为准，本文只记录**当前覆盖率、缺口和操作方式**。

## 1. 当前覆盖率

运行 `cd frontend && node scripts/check-i18n-keys.mjs` 的结果：

| locale | 自有译文 | 覆盖率 | 回退 |
| --- | --- | --- | --- |
| `zh-cn` | 3026/3026 | 100% | 无（第一基准） |
| `zh-hk` | 3026/3026 | 100% | 变体基准 |
| `zh-mo` | 3026/3026 | 100% | → `zh-hk` |
| `zh-tw` | 3026/3026 | 100% | 变体基准 |
| `ja-jp` | 3026/3026 | 100% | → `zh-cn` |
| `ko-kr` | 2813/3026 | 93% | 缺 213 → `zh-cn` |
| `de-de` | 3026/3026 | 100% | → `en-gb` |
| `en-gb` | 3026/3026 | 100% | 第二基准 |
| `en-us` | 108/3026 | 3.6% | 其余 2918 → `en-gb` |
| `es-es` | 3026/3026 | 100% | → `en-gb` |
| `fr-fr` | 3026/3026 | 100% | → `en-gb` |
| `it-it` | 3026/3026 | 100% | → `en-gb` |
| `pt-pt` | 3026/3026 | 100% | → `en-gb` |

脚本最后输出 `OK：13 个语言文件通过质量校验`。这说明结构合法、key 集合通过；**不代表 `en-us` 需要补到 100%**。

- `en-us` 的设计是**只存与 `en-gb` 不同的差异**，其余回退 `en-gb`；3.6% 是预期行为，不是缺口。
- 当前真正的翻译缺口是 `ko-kr` 的 213 个 key。
- `zh-mo`、`ja-jp`、`ko-kr` 等即使自有译文缺失，也会沿回退链渲染，不会空白。

## 2. 目录与实现

| 位置 | 作用 |
| --- | --- |
| `frontend/i18n/messages/{locale}.json` | 13 个语言文件 |
| `frontend/lib/i18n.ts` | `LOCALE_LIST`、白名单、回退链 |
| `frontend/i18n/merge.ts` | `expandFlatKeys`、`stripEmptyLeaves`、兜底合并 |
| `frontend/i18n/provider.tsx` | `t()`、缺 key 告警 |
| `frontend/i18n/glossary.json` | 术语真值表 |
| `backend/app/core/locales.py` | 后端白名单兼容 shim |
| `backend/app/integrations/locales.py` | 后端 `SUPPORTED_LOCALES` 真值 |
| `frontend/scripts/check-i18n-keys.mjs` | key 一致性 / 覆盖率检查 |
| `frontend/scripts/merge-batch.mjs` | 批次译文合并 |

## 3. 补齐流程

1. 先跑 `node scripts/check-i18n-keys.mjs`，拿到缺口清单。
2. 优先补访客可见顺序：`nav/common → home/about → events/join → auth/account/profile → 其余前台 → setting → admin`。
3. 大批量走批次文件，不直接手改大 JSON：

```bash
node scripts/merge-batch.mjs <batch.json>
node scripts/check-i18n-keys.mjs
```

4. 新增 key 先在 `zh-cn` 与 `en-gb` 两份基准补齐；其余语种可延后，由回退链兜底。
5. 提交前确认 `prebuild` 能通过：它会执行 `generate-locales.mjs` 与 `check-i18n-keys.mjs`。

## 4. 操作禁忌

- **不要整文件 `JSON.parse` 后 `JSON.stringify` 重写**：会重排 key、丢失格式，产生巨大 diff。改 locale 只能行级插入/替换。
- **`en-us` 不要复制 `en-gb` 全量文本**：只写差异；相同内容由回退提供。
- **新命名空间不要带点号**：`expandFlatKeys` 会把含点的扁平 key 展开成对象，容易和嵌套结构冲突。
- **不要简转繁**：港澳台三地术语不同，按 `glossary.json` 手写。
- **占位符必须一致**：`{name}` 的数量与拼写要和基线一致，合并器会校验。
- **不要新增第 14 种语言**：白名单硬锁 13 个；新增/删除必须同时改前后端与脚本，否则 `predev` / `prebuild` 失败。

## 5. 下一步

- 补 `ko-kr` 剩余 213 个 key，按页面可见度分批。
- 桌宠面板（`lib/pet/strings.ts`）与 `/admin/pet` 目前只有中/英两套，其他 locale 回落英文；需要接入 13 语种或至少补齐主要语种。
- 后台新页面落地后，同步补 `zh-cn` / `en-gb` 骨架。
- 每次大改后重跑检查，记录覆盖率高点作为下一次的棘轮基线。
