# AI 网页桌宠：当前实现与后续计划

> 核对日期：2026-11-29。原始需求见 [pet-web/网页AI桌宠-需求记录.md](pet-web/网页AI桌宠-需求记录.md)。
> 结论先说：**前后端主体已落地；2026-11-29 起身体渲染换成 Coopanion 运行时，网页端默认一只 DeepSeek 大肥鱼，另可切换用户导入的 Claude 娘形象包。大肥鱼的 8 套配色只是同一只鱼的皮肤，不再展示成 10 个角色。账号昵称初始化、可编辑长期记忆、浏览器语音输入、头顶内联对话卡、图片附件、逐字念白、排队、朗读、大小/透明度都已接。`next build`、`tsc`、后端测试与游客态浏览器验收已通过。剩余真实多模态模型联调、登录态浏览器验收、模型驱动的 ask/工具调用与桌宠面板 13 语种。**

## 1. 目标与边界

- 只在官网视口内活动，不做跨应用桌面悬浮。
- 网页端默认 **DeepSeek 大肥鱼**：DeepSeek 是官方名，大肥鱼是民间叫法；同屏多只只是同一形象的克隆。另接入用户提供的 **Claude 娘**（`gpt-claude` 形象包），作为可切换的第二形象，不是大肥鱼的配色。
- 默认右下角，可拖动、可收起；用户只改自己的形象、配色与服装，隐藏/归位是必要操作。
- 动作、摸头、生气/哄回、小本子、友谊、额度、MCP 工具。
- `MAX_PETS=3`，手机端 `mobile_max_pets=1`。大肥鱼配色 8 套（`deepseek / harness / chatgpt / claude / gemini / qwen / kimi / minimax`）只是“DeepSeek 在中转站伪装其他 AI”的皮肤梗，不改模型、不改人设；服装 3 套（女仆/披风/制服）。Claude 娘只有原画一套，不套大肥鱼的配色/服装。不接入 Coo。
- 首次进入按账号维度展示初始化：直接读取账号昵称称呼用户，不再询问“怎么称呼你”；可选项只落在相处方式与走动频率。
- 聊天输入框支持浏览器 Web Speech API 语音输入；不支持时降级为打字。

## 2. 代码地图

| 层 | 文件 | 状态 |
| --- | --- | --- |
| 后端路由 | `backend/app/api/pet.py` | 已实现用户端 + 管理端接口 |
| 数据模型 | `backend/app/db/models.py` 中 `PetUserState`、`PetInstance`、`PetConversation`、`PetMessage`、`PetMemory`、`PetWarning`、`PetQuota`、`PetFriendship`、`PetMcpCredential` | 已建模 |
| 迁移 | `backend/alembic/versions/0011_pet_web.py` + `0012_pet_message_images.py` | 已执行；开发库 `alembic current = 0012 (head)` |
| 网关 | `backend/app/services/pet_gateway.py` | OpenAI-compatible；无 key 自动 mock |
| 内容安全 | `backend/app/services/pet_safety.py` | 辱骂/威胁/敏感话题/玩笑判定与警告升级 |
| Schema | `backend/app/schemas/pet.py` | 请求/响应模型 |
| 前端总层 | `frontend/components/pet/PetLayer.tsx` | 整页自由走动、拖动/抛掷交给 Coopanion；桌面最多 3 只、手机 1 只；页面事件气泡；位置节流回写 |
| 卡片与面板 | `frontend/components/pet/PetCard.tsx`、`PetPanels.tsx` | 身体不装卡片，整页舞台；脚下胶囊随脚底坐标移动；面板贴身体侧边展开，五个 tab；聊天面板含语音输入与可编辑长期记忆 |
| Coopanion 身体 | `frontend/components/pet/CoopanionStage.tsx`、`frontend/public/coopanion/` | 上游 `web/kit/body.js`；大肥鱼走 `web/whale/figure.js`，Claude 娘走 `gpt-claude/figure.js`；整页 free roam / 原生拖拽 / 抛掷；大肥鱼 8 套配色 × 3 套 outfit；AGPL 代码独立放 public，不打进 Next bundle |
| 初始化向导 | `frontend/components/pet/PetOnboarding.tsx`、`frontend/lib/pet/prefs.ts` | 账号昵称直接称呼；相处方式/走动频率存 localStorage，聊天时作为 `persona` 传给后端 |
| API 客户端 | `frontend/lib/api/pet.ts` | bootstrap、pets、conversations、SSE 聊天、notebook、memory、quota、管理端接口 |
| 素材映射 | `frontend/lib/pet/assets.ts`、`frontend/lib/pet/outfits.ts`、`frontend/lib/pet/strings.ts` | 形象 → Coopanion 包；大肥鱼配色/装扮映射集中在 `outfits.ts`，Claude 娘缩略图在 `gpt-claude/thumbs/`；UI 文案目前只有中/英两套 |
| 前端挂载 | `frontend/app/[locale]/layout.tsx` | 已挂 `<PetLayer />`；`/admin`、`/setting`、`/auth`、`/realname` 不渲染 |
| 管理端页面 | `frontend/app/admin/(dashboard)/pet/page.tsx`、`frontend/components/admin/pet/PetAuditManager.tsx` | 警告/问答记录/MCP 凭据三 tab；支持封禁/解封 |
| CrossPet 清理 | 已删除 `frontend/public/pets/`、`BigFishPet.tsx`、`BigFishAnimation.tsx` | 旧静态帧/WebM 不再作为主渲染或 fallback；缩略图改用 Coopanion `whale/thumbs/` |
| 角色装扮 | `frontend/public/coopanion/whale/{schemes,outfits,thumbs}/`、`frontend/public/coopanion/gpt-claude/` | 大肥鱼默认 `deepseek-maid`，可切 8 套配色 × 3 套服装，组合成 `<scheme>-<outfit>`；Claude 娘只有原画一套。形象存 `gdueca:pet:figure`，配色存 `gdueca:pet:scheme`，服装按角色 key 存 localStorage |
| Coopanion 授权 | `frontend/public/coopanion/LICENSE`、`THIRD_PARTY_NOTICES.md`、`gpt-claude/README.md` | 代码 AGPL-3.0-or-later；`web/whale` 贴图不随 AGPL 授权；`gpt-claude` 原包声明未取得授权、禁止商用，只用于非商业展示 |

`frontend/proxy.ts` 的 matcher 已加入 `coopanion/`，否则静态 JS/PNG 会被 locale 重定向成 301 后 404。新增静态素材目录时继续沿用该豁免。

## 3. 后端能力

### 3.1 用户端接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/pet/bootstrap` | 一次拿到开关、角色、我的宠物、额度、未读状态等 |
| GET/POST | `/api/pet/pets` | 列出/创建宠物实例 |
| PATCH | `/api/pet/pets/{id}` | 改名、换角色、位置/显示设置 |
| POST | `/api/pet/pets/{id}/pat?action=pat\|apologize` | 摸头 / 道歉 |
| GET/POST | `/api/pet/conversations` | 会话列表 / 新建会话 |
| GET | `/api/pet/conversations/{id}/messages` | 历史消息 |
| DELETE | `/api/pet/conversations/{id}` | 删除会话 |
| GET | `/api/pet/notebook` | 小本子（相处记录、成就、友谊） |
| GET/POST | `/api/pet/memory` | 长期记忆列表 / 手动新增（上限 40 条） |
| PATCH/DELETE | `/api/pet/memory/{id}` | 编辑 / 忘记一条记忆 |
| GET | `/api/pet/quota` | 当前额度 |
| POST | `/api/pet/chat?stream=true\|false` | 聊天；默认 SSE，`stream=false` 降级普通响应 |
| POST | `/api/pet/mcp` | MCP 工具调用入口 |

### 3.2 管理端接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/admin/pet/settings` | 读取桌宠运营设置、模型状态、额度与桌面端专属项 |
| PATCH | `/api/admin/pet/settings` | 修改漫游、缩放、装扮库、默认装扮、提示词、人数上限、模型名/网关地址 |
| GET | `/api/admin/pet/warnings` | 警告记录 |
| GET | `/api/admin/pet/messages` | 聊天记录审阅 |
| POST/DELETE | `/api/admin/pet/users/{id}/ban` | 封禁/解封 AI 使用权 |
| GET/POST | `/api/admin/pet/mcp/credentials` | MCP 凭据列表/创建 |
| DELETE | `/api/admin/pet/mcp/credentials/{id}` | 删除凭据 |

管理端接口当前用 `content` 权限；后台页面 `/admin/pet` 顶部是 `PetSettingsManager`（运营设置），下方是 `PetAuditManager`（审计），挂在系统组。

运营设置存 `site_config.data["pet"]`，公开 bootstrap 只透出 `appearance`：`roam`、`scale`、`auto_walk`、`figure_options`、`default_figure`、`outfit_options`、`scheme_options`、`default_scheme`、`default_outfits`、`max_pets`。普通用户端只保留形象、配色、服装、折叠、隐藏、归位，不再暴露自动行走或提示词。

模型名和网关地址可在线改，下一次请求即生效；`PET_AI_API_KEY` 仍只从环境变量读取。桌宠设置与站点文案共用 `site_config` 一行 JSON，公开 `GET /api/site-config` 会剔除 `pet` 键，后台保存站点内容与“恢复默认”也会保留 `pet`，避免提示词、网关地址被公开或误清空。后台只显示「已配置 / 未配置」。

### 3.3 配置开关

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PET_WEB_ENABLED` | `auto` | `auto` = dev 开、prod 关；`true/false` 显式覆盖 |
| `PET_AI_PROVIDER` | `deepseek` | 网关提供方标识 |
| `PET_AI_BASE_URL` | 空 | OpenAI-compatible 端点；空则 mock |
| `PET_AI_API_KEY` | 空 | 为空则 mock，不产生费用 |
| `PET_AI_MODEL` | `deepseek-chat` | 模型名 |
| `PET_AI_TIMEOUT_SECONDS` | `45` | 上游超时 |
| `PET_DAILY_REQUESTS` | `20` | 普通用户每日请求数 |
| `PET_DAILY_TOKENS` | `30000` | 普通用户每日 token |
| `PET_GLOBAL_DAILY_TOKENS` | `2000000` | 全平台每日 token 预算 |
| `PET_CHAT_RETENTION_DAYS` | `120` | 原始聊天保留天数 |

额度、`PET_AI_*` 仍是部署级默认值；后台可覆盖模型名、网关地址、漫游、缩放、装扮库、提示词、人数上限。API Key、每日请求/token 预算仍由环境变量控制，避免密钥和全局预算被普通内容编辑误改。

额度规则：管理员与 `club_position` 非空的社团成员不限额；普通登录用户按日额度，三只宠物共享；按 `Asia/Shanghai` 每日 00:00 重置；全局预算防止单请求打穿账单。

### 3.4 安全策略

`pet_safety.classify` 区分 `ok / abuse / threat / sensitive`：

- 敏感话题只做中性拒答，累计警告并留审计；政治类不提供“强制回答”旁路，非政治超纲话题只记录“强制提问”，不把原文发给上游。
- 人身攻击/威胁不开放强制回答；严重可封禁 AI 使用权。
- 玩笑需要同时满足“关系较好 + 玩笑信号 + 不涉及家人/身份/威胁/性骚扰”，否则先软边界。
- 警告落 `PetWarning`；封禁写 `PetUserState.ai_banned_until`。

## 4. 前端现状

已落地：

- **总层 `PetLayer`**：整页 free roam，位置持久化；桌面最多 3 只、手机和 iPad 触屏只显示 1 只；打开聊天/设置/导航时暂停漫游；页面切换、登录、公告/活动更新、表单成功/失败会触发表情与气泡。
- **游客模式**：未登录也能显示一只游客桌宠，位置存 `localStorage`；登录后切换到账号宠物，并播放“你回来啦”。
- **卡片 `PetCard` + 面板 `PetPanels`**：聊天、设置、小本子、友谊、额度五个 tab；支持摸头、道歉、生气表情、形象切换、收起/展开、隐藏、归位、再养一只。身体由 `CoopanionStage` 整页渲染，工具栏和面板优先跟随实际渲染包围盒（`getBoundingClientRect`），逻辑脚底坐标只作兜底。桌面端工具栏照 Coopanion 默认隐藏，指针贴到身体才出现，移开后 2.6 秒收起；触屏设备没有 hover，工具栏常显。
- **触摸交互**：`pointerType=touch/pen` 会自动切到触屏模式，工具栏常显、按钮放大到 36px；iPadOS 和 Windows 触摸屏都能单指拖动、甩出、点工具栏打开聊天；双指缩放交给浏览器，身体区域使用 `touch-action:none` 防止拖动时页面跟着滚。双击仍按设置打开聊天；触屏没有原生 `dblclick`，用两次轻点间隔 <320ms 识别。长按身体 560ms 等价右键菜单。iPad Safari `pointerup` 偶发 `0,0` 时用最后一次 touch 坐标兜底，避免松手把身体丢到左上角。触屏落点在身体包围盒内会临时锁住页面选区（`selectstart` / `touchmove` / `click`），身体压在按钮或正文上也不会穿透选中整页文字；`touchstart` 只在透明包围盒、未真正按住身体时取消，避免吞掉 `pointerup` 把戳一戳变成拖拽。
- **手机气泡站位**：宽 <768px 时只显示最新一条回复，身体上方通过 `topMargin` 预留空间，气泡以实际身体包围盒中心/顶部为锚点，不再退回屏幕最左侧。桌面和平板仍保留最多 3 条气泡队列。
- **Coopanion 交互壳层**：悬浮栏默认只有“聊天 / 语音”，最多 6 个，可在设置里增减小本子、友谊、额度、摸头、走动、音效、夜间、大小、透明度、装扮、隐藏；右键身体弹出“设置 / 暂停 / 隐藏”竖排 + 已选动作网格；双击默认打开聊天，单击仍是摸头；语音按钮直接打开聊天并自动开始收音。大小/透明度点开后会在身体旁钉一条滑杆，再点一次或 Esc 收起。偏好存 `gdueca:pet:hover-actions`、`gdueca:pet:double-click-chat`、`gdueca:pet:roam`、`gdueca:pet:sound`、`gdueca:pet:scale`、`gdueca:pet:fade`。
- **声音与状态**：身体音效由 `lib/pet/sfx.ts` 用 WebAudio 合成，首次指针按下才解锁 AudioContext；聊天的 thinking、语音的 listening 会同步到头顶状态气泡；气泡默认按 Coopanion 头部锚点排队，最多 3 条（手机只显示最新一条），用户说的话用虚线气泡单独区分，点气泡可关闭。
- **形象/文案分层**：功能交互按 Coopanion（整页 free roam、原生拖拽、悬浮工具条），形象名称/标语/描述按 CrossPet 口径。大肥鱼用“有点懒、爱吃、但会认真记住你”；Claude 娘用 CrossPet 原文“温柔、安静、爱读书，有点害羞，抱着一本书，用羽毛笔写字”。聊天时 `figure` 随请求上送，后端按当前形象切换 `_system_prompt` 的名字、标语和口吻，不把 Claude 娘说成大肥鱼。
- **聊天**：`streamPetChat` 消费 SSE；失败自动降级一次非流式；再失败把错误留在面板。游客聊天有本地拟人回复。
- **API 客户端**：`frontend/lib/api/pet.ts` 已覆盖 bootstrap、pets、conversations、messages、SSE、notebook、quota 及管理端接口。
- **管理端**：`/admin/pet` 页面 + `PetAuditManager`，三 tab：警告、问答记录、MCP 凭据；支持封禁/解封、创建/吊销凭据，凭据只显示一次。
- **CrossPet 清理**：`BigFishPet.tsx` / `BigFishAnimation.tsx` / `frontend/public/pets/` 已删除；角色卡与折叠头像改用 Coopanion `whale/thumbs/`，加载失败也只用缩略图兜底。

- **Coopanion 内联对话**：聊天优先走头顶 `PetInlineChat`，完整面板只作展开后的历史视图。游客先出确认卡（去登录领养 / 先在这里聊）；输入卡支持文字、粘贴/拖入最多 4 张图、快捷问法（按 1/2/3 发送）、等待进度、回复中排队、32ms 逐字吐字、Web Speech 朗读与语音直入；额度 429 出额度确认卡；`site` / `image` 状态标成“查站内 / 看图片”。图片只缩不放，长边 2048、6MB 上限，前端压成 JPEG；后端按 OpenAI vision 分块转发。用户可调 50–300% 大小、40–100% 透明度，偏好存 `gdueca:pet:tts`、`gdueca:pet:scale`、`gdueca:pet:fade`。
- **内联卡定位**：头顶空间够时贴着头部向上展开并带尾巴；头顶被导航挡住时优先挪到身体左侧，左侧不够再放右侧，卡片底部不压住脸。
- **页面准入**：`lib/pet/access.ts` 统一判断——整站公开页是桌宠的桌面，`/setting` 用户设置可进；`/admin`、`/auth`、`/realname`、`/api` 一律不渲染桌宠。设置面板只提供“打开用户设置”，没有后台入口，并明确写“管理后台不向桌宠开放”。`/setting` 不在 `[locale]` 布局里，登录校验通过后由 `SettingProviders` 单独挂 `PetLayer`。
- **模型驱动站内工具**：后端 `CHAT_TOOLS` 提供 `search_site`、`list_announcements`、`list_activities`、`ask_user`、`confirm_open_page`。`_generate_with_tools` 最多跑 3 轮 function calling，把工具结果回填给模型再生成回答；`ask_user` / `confirm_open_page` 一旦出现就停轮，由前端渲染可点击选项或页面确认卡，模型不能替用户选。`confirm_open_page` 只允许公开页和 `/setting/display`，`/admin` 在工具层直接拒绝。`ask` / `confirm` 通过 SSE `meta` 下发；非流式响应同名字段返回。mock 网关没有工具调用，仍走原来的拟人兜底。
- **完整对话页图片**：`PetChatPanel` 增加图片托盘、粘贴/拖入、最多 8 图、4000 字上限，发送与降级请求都带 `images`；后端 `ChatRequest` 图片上限同步到 8。用户消息落库时只保存长边 160px 的 JPEG 缩略图，原图不写库，刷新或切换会话后仍能看到图片气泡。内联卡仍按 Coopanion 的 4 图、500 字打字上限。
- **完整对话页模型卡**：`PetChatPanel` 与内联卡一样消费 SSE `meta` 的 `ask` / `confirm`。`ask` 选项直接作为下一条用户消息发送；`confirm` 只对通过准入的路径出按钮，`/setting/display` 不再错误地补语言前缀。

仍未完成：

- **13 语种**：`lib/pet/strings.ts` 只有中/英两套，其他 locale 回落英文；`PetAuditManager` 与 `/admin/pet` 也只做 zh/en。
- **模型驱动剩余项**：站内 World 工具、ask、confirm 已接 function calling；Coopanion 的电脑操作、截图、World 扩展市场属于桌面端能力，按“网站即桌面”口径不做。仍需配真实模型确认上游对 `tools` / `tool_calls` 的兼容性。
- **图片真实链路**：完整对话页 8 图、内联卡 4 图与后端 vision 分块已通；仍需配真实多模态模型做“发图→模型看见→回复”的端到端验收，上游不认图时当前只走文本兜底。
- **真实模型**：`PET_AI_BASE_URL` / `PET_AI_API_KEY` 为空时走 mock，界面会显示 mock 回复；需要配置 DeepSeek 或其他兼容网关后做真实联调。
- **登录态浏览器验收**：游客态已验收；普通用户额度、管理员封禁、多宠物同屏的登录态视觉验收仍需真实账号。
- **移动端实机**：390×844 手机视口已验收“顶部站位 + 最新一条气泡在头顶”；777×540 iPad 视口（截图同尺寸）已验收单指拖动、工具栏贴身体、长按菜单和选区锁；真实 iPad Safari / 手机仍建议复验一次。
- **视觉细节**：整页 free roam 的边界、窄屏面板方向、多宠同屏互不遮挡，仍需逐项验收。

> CrossPet 旧素材与旧组件已于 2026-11-29 清理；回滚需要回到对应历史提交，不再在 `public/pets/` 保留一份。

## 5. 建议推进顺序

**P0：先把当前实现跑通并验收**

1. ✅ 开发库迁移已到 `0012 (head)`。
2. ✅ `next build`、`tsc --noEmit`、`tests/test_zpet.py`、`tests/test_pet_tools.py` 已通过；游客态浏览器已验收整页站位、游客聊天、五个面板入口、拖动/抛掷、隐藏/召回；悬浮栏默认聊天/语音、右键菜单、气泡队列与用户气泡已验收。模型 `ask` / `confirm_open_page` 卡片用假 SSE 验收，`search_site` 工具回填用假网关直连数据库验收。
3. ⬜ 配置真实 `PET_AI_BASE_URL` / `PET_AI_API_KEY`，确认上游是否支持 `tools` / `tool_calls`，以及 mock 与真实回复的切换提示。
4. ⬜ 登录态逐项检查多宠物布局、手机 1 只、收起/归位/自动行走。

**P1：补齐产品边界**

1. 桌宠面板与 `/admin/pet` 的 13 语种文案。
2. SSE 断线重连、超时提示、非流式降级的用户可见状态。
3. 安全策略测试：敏感、辱骂、玩笑、强制提问审计、封禁。
4. 管理端权限与审计：封禁理由、聊天记录保留、MCP 凭据轮换。

**P2：质量与素材**

1. 额度跨日重置与全局预算测试。
2. 旧 WebM 原型与重复素材的清理方案。
3. 素材授权复核：官网若接商业赞助/广告，CC BY-NC-SA 立绘不能继续使用。

## 6. 验收清单

- [x] `GET /api/pet/bootstrap` 在登录/未登录下都返回合理结构。
- [x] `GET/POST/PATCH/DELETE /api/pet/memory` 完成真实写库、列表、编辑与删除（`test_zpet.py::test_pet_memory_crud`）。
- [x] 8 套 Coopanion 配色（deepseek/harness/chatgpt/claude/gemini/qwen/kimi/minimax）在浏览器逐个 `createWhaleFigure` 加载成功。
- [ ] 登录态初始化向导的实际视觉与昵称文案（游客态不会显示，需真实账号清 localStorage 后验收）。
- [x] `POST /api/pet/chat?stream=true` 能逐字出字；失败可降级非流式。
- [x] 用户消息图片落库为 160px JPEG 缩略图，`GET /messages` 刷新后返回 `images`；原图不写库（`test_pet_tools.py` + `test_zpet.py`）。
- [x] 完整对话页与内联卡都能渲染模型 `ask` / `confirm`；确认路径先过 `petAllowedOnPath`，`/setting/display` 保持独立路由。
- [x] 摸头/道歉改变状态与动画；刷新后位置与角色仍在（接口与游客本地存储已验证）。
- [x] 悬浮栏默认只有“聊天 / 语音”，指针贴到身体才出现；右键身体弹出设置/暂停/隐藏与已选动作网格；双击打开聊天。
- [x] 聊天回复与用户消息进入最多 3 条的气泡队列；手机只显示最新一条并固定在身体上方，桌面贴顶时避开站点导航；触屏选区不会穿透整页。
- [x] WebAudio 音效在首次指针按下后才创建 AudioContext；设置里可开关音效，刷新后保留。
- [ ] 普通用户第 21 次请求被额度拦截；管理员/社团成员不拦截（接口逻辑已写，真实账号未验收）。
- [x] 敏感/辱骂写入警告；政治类不提供强制旁路，非政治超纲只留强制提问审计。
- [x] 管理端能看警告/消息、封禁/解封、创建/删除 MCP 凭据（接口回归测试）。
- [ ] 手机宽度只显示 1 只；`/admin`、`/auth`、`/realname` 不渲染桌宠；`/setting` 属于用户设置，桌宠正常显示（代码已做，登录态实机未验收）。
- [x] 素材署名与许可文件随构建保留。

## 7. 本次验收命令

```powershell
cd backend
.\.venv\Scripts\python.exe -m alembic current
.\.venv\Scripts\python.exe -m pytest tests/test_zpet.py tests/test_pet_tools.py -q
.\.venv\Scripts\python.exe -m pytest tests/test_security.py tests/test_error_contract.py -q

cd ..\frontend
npx tsc --noEmit
npm run build
```

> 测试模块共享同一个临时库，`test_zpet.py` 会完成超管首次改密；因此宠物套件与安全套件分开跑，避免后跑的 `test_security.py` 看到已改密的超管状态。

## 8. Coopanion 身体层与同步边界

- 上游：`https://github.com/Pal-AI-Lab/Coopanion`；当前快照 commit `5210501189e96bd605719635b961c72a9ece8b83`（release `v0.2.25`）。
- 只移植 `packages/cortico-world-desktop-pet/web/kit/` 与 `web/whale/`，以及 `LICENSE`、`THIRD_PARTY_NOTICES.md`；**不接入** Electron 宿主、Coo、本地 ASR、电脑操作/CUA、单实例服务。
- 静态文件放 `frontend/public/coopanion/`，由 `CoopanionStage.tsx` 运行时 `import()`，避免 AGPL 代码进入 Next bundle。`proxy.ts` 已豁免 `coopanion/`，否则会被 locale 前缀 301 到 404。
- 同步方式：上游仍是 zip 快照（`legacy/coopanion` 无 `.git`）；网络恢复后可改为 git submodule 或定时 Action 拉取 `v0.2.x` tag，但上游 `web/kit` API 会变，必须人工回归 `createPet`/`createWhaleFigure` 的签名后再合并，不能自动并到生产。
- 许可证：Coopanion 代码 AGPL-3.0-or-later；`web/whale` 贴图不在 AGPL 内，围裙上的 OpenAI/Anthropic/Google/Kimi 等标志归各自公司。公开部署前需由项目负责人确认 AGPL 公开义务与大肥鱼贴图授权；当前只做内部/开发验收。
