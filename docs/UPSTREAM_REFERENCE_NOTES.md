# 上游参考仓库阅读笔记（仅供学习，不入库）

> 本目录只用于阅读参考。`legacy/` 已写入根 `.gitignore`，不会进入仓库、不会参与构建，
> 也不会被复制进产品代码。所有借鉴均以「理解设计意图后独立实现」为准，不搬运源码。
> **例外**：CrossPet 的角色素材已按 CC BY-NC-SA 4.0 复制到 `frontend/public/pets/`，必须保留署名与许可文件；见第 6 节。

## 0. 来源与授权边界

| 仓库 | 本地位置 | 用途 |
| --- | --- | --- |
| `Xinghongia/Kirameku` | `legacy/Kirameku` | 个人内容站后端 + 后台（后台基于 vue-pure-admin 模板） |
| `heiehiehi/XinghuisamaBlogs` | `legacy/XinghuisamaBlogs` | Next.js 个人博客前台 + 管理端 |
| `kobaridev/RyuChan` | `legacy/RyuChan` | Astro 5 + React 19 + Tailwind 静态博客模板（内容仓 / CMS 分离） |
| `lokicorvus/crosspet` | `legacy/crosspet` | 跨 AI 桌面桌宠（Electron），网页桌宠的动作/状态/小本子参考 |
| `claudia-pet` | `legacy/claudia-pet` | 桌宠交互与视觉参考 |

第三个仓库 `RyuChan` 已补齐，见第 3 节。

**边界**：只读结构、配色、排版、交互思路；不复制组件源码、不照搬文案、不引入其依赖与字体。
本仓库仍遵守自身设计规范（系统字体、克制科技风、原生滚动条、原子间距常量）。

## 1. XinghuisamaBlogs：可借鉴的设计语言

- **便当格首页**：`lg:grid-cols-12` 拆 7/5、4/8 两行组合，资料卡 + 播放器 + 文章轮播 + 照片墙拼成一张“信息桌面”。我们首页已有 `Hero + EventsPreview + QuickNav` 的便当结构，无需重做，只在卡片密度上向其靠拢。
- **玻璃质感卡片**：`bg-white/40 + backdrop-blur-md + border-white/40 + shadow-xl`，配合 `rounded-3xl` 与 `hover:scale-[1.02]`。我们的卡片是实底 + 细边框，保留实底以免与规范冲突，但吸收了「悬停微抬升」的节奏（博客卡片已有 `hover:-translate-y-1`）。
- **版式层级**：正文用衬线字体、标题 `font-black + tracking-tight`、元信息用等宽小字。我们因规范禁用 Web 字体，继续用系统字体，但保留「展示型标题 + 等宽编号」这一组对比。
- **环境动效**：萤火虫、樱花、弹幕、呼吸渐变背景。这类效果对个人站合适，对协办公开站点属于噪声，**不采纳**；只保留 `prefers-reduced-motion` 的分支意识。
- **导航行为**：下滑隐藏、上滑出现，当前项用一个小圆点标记。我们的导航规范固定常驻，不做隐藏，避免影响可发现性。
- **阅读辅助**：目录、返回顶部、悬浮工具栏。目录（TOC）是纯收益功能，已在文章详情页独立实现 `components/blog/TableOfContents.tsx`。

## 2. Kirameku：可借鉴的工程结构

- 后端与后台分离部署，后台是 `vue-pure-admin` 二次开发，前端产物直接由后端静态托管；部署笔记里明确记录了 **Nginx 缓存旧 HTML 导致混合内容** 的排查路径。对应到我们：发布后必须保证 HTML 与 chunk 版本一致，`no-store` 只用于 HTML，静态资源长缓存。
- 管理端按「内容 / 媒体 / 系统」分区，资源上传与回收站是独立模块。我们的后台已有同类分区，继续沿用，不为了“像上游”而改目录。
- 其 `admin` 目录是一个完整模板，**不引入**：我们的管理端是自研 shadcn 体系，混入 Vue 模板会破坏技术栈一致性。

## 3. RyuChan：Astro 博客的版式与组件拆分

- **技术形态**：Astro 5 + React 19 + Tailwind，内容仓与前端仓分离，Cloudflare Pages/Worker 部署；`src/components` 按 `mdx / sidebar / widgets / music / comments / admin` 分层，单文件普遍 <200 行。这一点对我们 P2-04 的拆分方向有直接参考价值：**按“领域 + 展示单元”拆文件，而不是按行数硬切**。
- **卡片语言**：`temple/Card.astro` + `BaseCard.astro` + `PostCard.astro` 三层组合。列表卡在移动端与桌面端是两套布局（竖排图在上 / 横排图在右），封面 `object-cover`，悬停时叠黑色遮罩 + 右箭头 + 图片 `scale-110`。我们吸收“移动/桌面双布局 + 封面悬停反馈”，但保持自身实底卡片与无遮罩规范。
- **元信息排版**：日期、字数/阅读时长、徽标用 `lucide` 图标 + `text-sm opacity-75` 的等宽网格排列。我们博客卡片可以照此把「日期 / 阅读时长 / 标签」压成一行图标组，减少纵向占用。
- **侧栏与目录**：`sidebar/TOCBar.astro` + `widgets/MobileTOC.astro` 同时提供桌面粘性目录与移动端折叠目录；`mdx/TocCollapse.astro` 用 `<details>` 做无 JS 折叠。我们的 `TableOfContents` 目前仅 `xl` 显示，后续可补一个移动端 `<details>` 变体，复用同一套 `h2/h3` 扫描逻辑。
- **MDX 组件族**：`Info / Warning / Success / Error / Collapse / LinkCard / ProjectCard / GitHubStats / TimeLine` 等提示卡与内容卡，统一走 `AlertBase` 配色。若博客要支持富内容，可独立实现一套轻量提示块，不引入 Astro 依赖。
- **不采纳**：Apple Music 全屏播放器、歌词补丁、Pagefind/Umami 统计脚本、Astro 组件运行时。我们的技术栈是 Next.js，跨框架搬运会制造双运行时。

## 4. 本次真正落地的改动

1. **文章目录（TOC）**：`components/blog/TableOfContents.tsx`，扫描正文 `h2/h3`、自动补锚点、`IntersectionObserver` 高亮当前章节、点击平滑滚动并同步 URL hash；标题少于 2 个自动隐藏；仅 `xl` 以上显示，移动端不占空间。文章详情页改为 `max-w-6xl` 双栏（正文 + 侧栏）。
2. **可访问性**：目录使用 `<aside aria-label>` + `aria-current="location"`，`prefers-reduced-motion` 下滚动退化为即时跳转。
3. **不引入**：粒子背景、自定义滚动条、Web 字体、第三方播放器、Vue 管理模板。

## 5. 与审计项的关系

- 本笔记服务于「主题样式 / 功能学习」，不改变审计报告的问题等级。
- 目录属于功能增强，不涉及既有接口契约；上线前只做前端 typecheck + build 验证。

## 6. Coopanion：网页桌宠的直接上游

- 仓库：`Pal-AI-Lab/Coopanion`，快照放在 `legacy/coopanion`；接入 commit `5210501189e96bd605719635b961c72a9ece8b83`（`v0.2.25`）。
- 形态：Electron 桌面桌宠；官网只接 `web/kit` 的动作/表情模拟与 `web/whale` 的大肥鱼本体，不接 Electron 宿主、Coo 形象、电脑操作和本地语音识别。
- 整页舞台：`CoopanionStage` 用 `fixed inset-0` 铺满视口，`roam: "free"` + `ground: "free"`，由 Coopanion 自己走动、拎起、抛掷；工具栏/面板只跟随脚底坐标。
- 已复制素材（`frontend/public/coopanion/`）：
  - `kit/body.js`、`kit/rig.js`
  - `whale/figure.js`、`model.json`、`tex/`、`feat/`、`schemes/`（8 套配色）
  - `whale/outfits/`（maid、cape、crew）、`whale/thumbs/`
  - `LICENSE`、`THIRD_PARTY_NOTICES.md`
- 角色装扮：10 个站内角色按 `<scheme>-<outfit>` 映射，不再全用 DeepSeek 默认女仆装；缩略图也来自 `whale/thumbs/`。
- CrossPet：旧静态帧、WebM、`BigFishPet.tsx`、`BigFishAnimation.tsx` 与 `frontend/public/pets/` 已移除，只保留历史提交可回滚。
- 授权边界：Coopanion 代码 AGPL-3.0-or-later；`web/whale` 贴图不随 AGPL 授权；围裙上的第三方标志归各自公司。
- 实现状态与接口见 [AI_PET.md](AI_PET.md)。
