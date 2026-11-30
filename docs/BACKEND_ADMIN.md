# 后端功能地图与后台布局 / 人机交互

> 核对日期：2026-11-29。菜单以 `frontend/app/admin/(dashboard)/layout.tsx` 的 `firstLevelItems` 为准；权限以后端 `backend/app/core/permissions.py` 为准。
> 本文只描述当前实现，不把旧版 26 页后台报告当作现状。

## 1. 后台信息架构：7 组 39 项

| 组 | 入口 | 二级项 | 说明 |
| --- | --- | --- | --- |
| 概览 | `/admin/dashboard` | 无 | 仪表盘；唯一无二级的顶级入口 |
| 审核 | `/admin/review` 等 | 注册审核、社团报名、学校认证、实名审核、密码重置、账号找回、Bug、举报 | 待办工单集中区，按“报名 → 身份 → 账号 → 反馈”排序 |
| 内容 | `/admin/blog` 等 | 博客、说说、项目、媒体、回收站 | 站点上“发出去的内容条目” |
| 站点 | `/admin/content/hero` 等 | Hero、内容块、站点文案、学院数据、友链 | 页面骨架与文案，不是内容条目 |
| 运营 | `/admin/announcements` 等 | 公告、首页通知、活动、活动分类、招新、邮件推送 | 对外发布动作；邮件推送受 `mail_system_ready` 控制 |
| 成员 | `/admin/members` 等 | 成员、用户、角色、换绑邮箱请求 | 人与权限 |
| 系统 | `/admin/settings` 等 | 站点设置、网页桌宠审计、外观主题、OAuth、SSO、封禁、访问控制、安全问题、系统重置、审计日志 | 仅 `admin` 及以上可见；危险操作集中在最后 |

注意：

- 39 项是**导航项**，不等于 39 个独立页面；`/admin/review?tab=...` 等多项共用一个路由。
- `回收站` 当前没有单独的 `modules` 限制；其余项按 `modules` 过滤。
- 网页桌宠审计挂在系统组 `/admin/pet`，使用 `content` 权限；页面与 `PetAuditManager` 已存在（未提交）。
- `docs/ADMIN_UI_REPORT.md` 里的“26 个页面 / 旧分组”已经是历史快照，不能用于验收。

## 2. 布局与人机交互

后台统一由 `frontend/app/admin/(dashboard)/layout.tsx` 提供外壳，自上而下：

1. **Break-Glass 红色警告横幅**：仅应急账号启用时出现，横跨全宽、不可关闭、永远第一行。
2. **顶部 Header**：左侧汉堡按钮；右侧通知铃铛、语言切换、主题切换、账号下拉。
3. **主体**：左侧单一可折叠 Sider + 右侧整块内容区，面包屑在内容区顶部。

侧边栏两种形态：

- **展开**：宽 `w-64`，图标 + 文字；一级有子项时在侧栏内垂直展开，**不新开第二列**。
- **折叠**：宽 `w-16`，仅图标；悬浮一级图标弹出 popover，显示标题 + 全部子菜单。
- 折叠状态存 `localStorage` 的 `gdueca-admin-sidebar`。
- 小屏（`< md`）不显示桌面 Sider，改为汉堡打开的左侧抽屉（约 `w-72`，最大 `85vw`）+ 半透明遮罩。

其他交互层：

- `CommandMenu`：后台命令面板，用于快速跳转/搜索。
- `NoticeHost`：全局轻提示；破坏性操作前用确认弹窗，不用浏览器 `confirm`。
- `BackgroundTaskFloat`：后台任务浮层，异步任务不阻塞页面。
- 通知铃铛、账号下拉、语言 popover、主题切换都放在 Header，避免在页面内重复。
- 触控目标按 HIG 思路保持足够大；移动端用抽屉与纵向堆叠，不把桌面表格硬缩。

## 3. 路由守卫与权限

`layout.tsx` 的界面层守卫顺序：

| 条件 | 行为 |
| --- | --- |
| 未登录 | 跳 `/login` |
| 普通账号（非后台角色） | 403 Forbidden |
| Break-Glass 且系统未初始化 | 跳 `/admin/setup` |
| `admin` / `editor` 未实名 | 跳 `/admin/realname` |
| `must_change_password` | 跳 `/admin/change-password` |

- 界面层只做可见性过滤；**接口权限由后端强制校验**，不能只靠隐藏菜单。
- 权限模块见 `backend/app/core/permissions.py` 的 `PERMISSION_MODULES`，角色默认矩阵见 `ROLE_DEFAULTS`。
- `super_admin` 恒全通过；`admin` 对内容类可 `view+manage`，对安全/登录/实名类通常只 `view`；`editor` 主要覆盖内容。
- 单个账号可通过 `users.permission_overrides` 覆盖矩阵，仅 `super_admin` 可写。
- `system` 组整体有 `roleGuard: "admin"`，`editor` 不显示；具体项再由 `modules` 与后端校验收窄。

## 4. 后端模块与页面归属

| 后台组 | 主要后端路由 | 备注 |
| --- | --- | --- |
| 概览 | `admin_stats`、`stats`、`health`、`version` | 仪表盘统计与健康状态 |
| 审核 | `register`、`club_apply`、`school_verify`、`realname`、`recovery_review`、`bug_report`、`reports` | 审核动作写审计；敏感操作二次确认 |
| 内容 | `blog`、`memos`、`projects`、`comments`、`tags`、`media`、`recycle`、`badges` | 媒体与回收站独立；删除走软删除/回收站 |
| 站点 | `hero`、`content`、`site`、`sys_data`、`friends`、`themes` | Hero/内容块支持多语言字段；主题是 CSS 变量包 |
| 运营 | `announcements`、`notifications`、`activities`、`activity_categories`、`recruitment` | 公告含富文本与多媒体预览；邮件推送受开关控制 |
| 成员 | `members`、`users`、`roles`、`email_change` | 用户 UID 为 9 位数字；角色矩阵与覆盖 |
| 系统 | `system`、`system_init`、`system_reset`、`security`、`oauth`、`sso`、`audit`、`db_maintenance`、`background_tasks` | 系统重置仅 `super_admin`；审计含操作/DB/后台任务三类 |
| 桌宠 | `pet`、`pet.admin_router` | `/api/pet` 与 `/api/admin/pet`；后台 `/admin/pet` 用 `content` 权限 |

## 5. 交互与实现约定

- **统一外壳**：新页面直接放进 `(dashboard)`，不要另起侧边栏或顶栏。
- **列表页**：优先复用 `components/admin/shared/AdminList` 等现有管理器，保持搜索、分页、空状态、批量操作一致。
- **表单**：统一用现有 `ui` 表单控件与校验；错误就近展示，成功走 `NoticeHost`。
- **危险操作**：封禁、重置、删除、系统初始化等必须有明确确认，并在文案里写清影响范围。
- **异步**：长任务走后台任务 + 浮层，不阻塞当前页面；轮询/SSE 要有失败降级。
- **多语言**：后台文案同样进 13 语种；新增 key 先补 `zh-cn` 与 `en-gb`，其余按回退链。
- **响应式**：桌面 Sider、平板可折叠、手机抽屉；表格在窄屏改为卡片/纵向信息块，不横向硬挤。
- **主题**：后台与设置页共用同一套 CSS 变量；新增颜色先进主题变量，不写死十六进制。

## 6. 当前施工状态（2026-11-29）

- 后台导航已重组为上述 7 组；`frontend/app/admin/(dashboard)` 下大量页面与 `components/admin/*` 管理器仍有未提交修改。
- 公告、审计、博客、招新、媒体、成员、项目、实名、学校认证、举报、密码重置、注册审核等页面都在改动中，因此**不要用旧截图或旧 IA 报告反推现状**。
- 后端 `hero.py`、`config.py`、`log.py`、`models.py`、`main.py`、`schemas/hero.py`、`tests/test_trace.py` 也有未提交修改；写文档时以工作区代码为准。
- 需要做后台截图或验收时，先启动 `.\site.ps1`，用测试管理员登录，再按当前菜单逐组核对。
