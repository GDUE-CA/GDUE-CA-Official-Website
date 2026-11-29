# Coopanion 大肥鱼身体（vendored）

- 上游：https://github.com/Pal-AI-Lab/Coopanion
- 快照 commit：`5210501189e96bd605719635b961c72a9ece8b83`（release `v0.2.25`）
- 来源目录：`packages/cortico-world-desktop-pet/web/kit/`、`web/whale/`
- 只用于官网网页桌宠的身体渲染（整页 free roam、走、跑、跳、坐、睡、被拎起、拖拽、甩出、落地、表情、音效挂点）。
- 已包含 `whale/schemes/`（8 套配色）、`whale/outfits/`（maid、cape、crew）与 `whale/thumbs/`；另有 `gpt-claude/`（Claude 娘形象包，来自用户提供的 `gpt-claude-v1.1.0.zip`）。
- 网页端形象：DeepSeek 大肥鱼（8 套配色 × 3 套服装）与 Claude 娘（原画一套）；不包含 Coo。
- 不包含 Electron 宿主、托盘、鼠标穿透、本地 ASR、电脑操作/CUA、单实例服务。
- 代码许可：AGPL-3.0-or-later，见 `LICENSE`；`web/whale` 贴图不随 AGPL 授权，围裙上的第三方标志归各自公司，见 `THIRD_PARTY_NOTICES.md`。
- `gpt-claude/` 原包声明“形象来自网络、未取得授权、禁止商用”，只用于个人/社团非商业展示；再分发前请自行确认权利，说明见 `gpt-claude/README.md`。
- 更新时不要直接覆盖生产：先比对 `createPet` / `createWhaleFigure` 签名和 `model.json`，再跑浏览器回归。
