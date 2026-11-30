# 当前架构与工程底座

> 核对日期：2026-11-29。本文描述**代码里实际存在**的架构，不写愿景。
> 历史工程规范（`SPEC.md`、`refactor-standard-spec.md` 等）只作参考，冲突时以本文和根 `README.md` 为准。

## 1. 技术栈

| 层 | 实际使用 |
| --- | --- |
| 前端 | Next.js 16.3.5（App Router + Turbopack）、React 19.2、TypeScript、Tailwind CSS、shadcn/Radix、Framer Motion、zod |
| 后端 | FastAPI 0.130、SQLAlchemy 2.0 async、Pydantic 2.10、Alembic 1.14、Uvicorn |
| 数据库 | 开发默认 SQLite（`sqlite+aiosqlite`）；生产 PostgreSQL（`asyncpg`） |
| 缓存 / 队列 | 当前没有 Redis 依赖；后台任务、限流、缓存均在进程内或数据库实现 |
| 部署 | 单脚本 `site.ps1` 启停；生产由 Nginx/Caddy 反代，后端只监听回环 |

前端依赖版本以 `frontend/package.json` 为准；后端以 `backend/requirements.txt` 为准。`SPEC.md` 里“PostgreSQL + Redis 固定栈”的表述与当前开发态不一致。

## 2. 运行与目录

```text
GDUE-CA-Official-Website/
├── frontend/                 # Next.js
│   ├── app/[locale]/         # 公开站点（13 语种）
│   ├── app/admin/            # 后台（(dashboard) 布局）
│   ├── app/setting/          # 用户设置
│   ├── app/auth/             # 登录/注册/找回
│   ├── components/           # 业务组件、后台管理器、pet 原型
│   ├── i18n/messages/        # 13 个 locale JSON
│   └── scripts/              # locale 生成、key 检查、API 类型生成
├── backend/
│   ├── app/api/              # 按域拆分的路由
│   ├── app/core/             # 配置、权限、CSRF、限流、trace、响应封装
│   ├── app/db/models.py      # 全部 ORM 模型
│   ├── app/services/         # 业务服务（学号、桌宠网关、安全等）
│   ├── alembic/versions/     # 迁移，当前仓库最新为 0011
│   └── tests/                # pytest
├── legacy/                   # 上游参考仓库，已在 .gitignore 中忽略
├── docs/                     # 本目录
└── site.ps1                  # 唯一启动/停止/状态脚本
```

## 3. 前端界面分层

- **公开站点**：`frontend/app/[locale]/**`，13 个 locale 共用一套路由；`frontend/proxy.ts` 负责 locale 前缀、登录态与 `pets/` 静态资源豁免。
- **后台**：`frontend/app/admin/(dashboard)/**`，统一由 `layout.tsx` 提供侧边栏、顶栏、面包屑、命令面板、通知与后台任务浮层。
- **用户设置**：`frontend/app/setting/**`，与后台共享主题、表单、通知等基础组件。
- **认证页**：`frontend/app/auth/**`，登录、注册、找回、重置等。
- **桌宠**：`frontend/components/pet/PetLayer.tsx` 是当前总层，挂在 `[locale]/layout.tsx`；整页舞台在 `CoopanionStage.tsx`，卡片/面板在 `PetCard.tsx` / `PetPanels.tsx`，管理端在 `/admin/pet`。CrossPet 旧原型与 `public/pets/` 已清理。

后台与设置页的主题、圆角、阴影、表单控件同源，避免两套视觉。公开站点以 sky 蓝为主色，紫/冰蓝/青只作低剂量点缀。

## 4. 后端域划分

`backend/app/main.py` 通过 `include_router` 挂载约 50 个路由模块，按职责可分为：

| 域 | 代表模块 | 主要职责 |
| --- | --- | --- |
| 认证与账号 | `auth`、`auth_admin`、`auth_sessions`、`register`、`account`、`email_change`、`recovery_codes`、`recovery_review`、`security_questions` | 登录、注册、会话、改绑邮箱、恢复码、安全问题 |
| 审核与准入 | `club_apply`、`school_verify`、`realname`、`bug_report`、`reports` | 社团报名、学校认证、实名、Bug、举报 |
| 内容 | `blog`、`memos`、`projects`、`comments`、`tags`、`media`、`recycle`、`badges` | 博客、说说、项目、评论、媒体、回收站、徽章 |
| 站点配置 | `site`、`hero`、`content`、`friends`、`themes`、`i18n_public`、`translations` | Hero、内容块、友链、主题、公开文案 |
| 运营 | `announcements`、`notifications`、`activities`、`activity_categories`、`recruitment`、`email_change` 等 | 公告、首页通知、活动、招新、邮件 |
| 组织与权限 | `members`、`users`、`roles`、`security`、`audit` | 成员、用户、角色权限、IP 规则、审计 |
| 系统 | `system`、`system_init`、`system_reset`、`sys_data`、`db_maintenance`、`background_tasks`、`health`、`version`、`geo` | 初始化、系统设置、数据维护、后台任务、健康检查 |
| 桌宠 | `pet` | 桌宠实例、会话、SSE 聊天、小本子、额度、MCP、管理端 |

统一约定：

- 路由按 `/api/...` 暴露，管理端与公开端常拆成 `public_router` / `admin_router`。
- 响应走 `app/core/responses.py` 的统一封装；业务错误用 `BizCode`。
- 权限以 `app/core/permissions.py` 的 `PERMISSION_MODULES` 与角色默认矩阵为准；接口层强制校验，前端过滤只是体验层。
- 写操作经过 CSRF、限流、IP 规则、Host 白名单；请求带 `X-Request-ID` / trace 头，日志统一格式。
- 审计分操作日志、数据库写操作 trace、后台任务 trace，均有保留期清理。

## 5. 数据与迁移

- 单一 `backend/app/db/models.py` 存放 ORM；按域可分为用户/认证、内容、活动/招新、权限/安全、系统配置、桌宠等表组。
- 开发库默认 `backend/assoc.db`；`backend/alembic/versions/` 当前仓库最新迁移是 `0011_pet_web.py`，其 `down_revision = "0010"`。
- **迁移是否已应用到某个数据库，必须现场核对**（`alembic current` / `alembic history`），文档不代替迁移状态。
- 新增字段优先走 Alembic；开发期也允许启动时补表，但生产必须以迁移为准。

## 6. 配置与开关

- 后端配置集中在 `backend/app/core/config.py`，读取 `backend/.env`；前端 `NEXT_PUBLIC_*` 在构建时固化。
- 开发默认：前端 3000、后端 8000、SQLite、邮件走 mock。
- 生产默认：后端只监听 `127.0.0.1`，对外由反代；`ENVIRONMENT=prod` 时桌宠 `PET_WEB_ENABLED=auto` 解析为关闭。
- 重要开关：`PET_WEB_ENABLED`、`PET_AI_*`、`MAIL_SYSTEM_READY`、`SUPER_ADMIN_ENABLED`（Break-Glass）、OAuth/SSO 凭据。

## 7. 常用命令

```powershell
# 启停与状态
.\site.ps1
.\site.ps1 -Status
.\site.ps1 -Stop

# 前端
cd frontend
pnpm install
pnpm dev
pnpm lint
pnpm test
pnpm build
pnpm codegen:api:check

# 后端
cd backend
pytest
alembic current
alembic upgrade head

# i18n
cd frontend
node scripts/check-i18n-keys.mjs
```

## 8. 与历史文档的关系

- `docs/SPEC.md`、`docs/refactor-standard-spec.md`、`docs/icon-vectorization-exec.md` 是 2026-10 前后的工程规范/执行记录，仍有设计参考价值，但不再是“唯一真值源”。
- `docs/ADMIN_UI_REPORT.md` 记录的 26 页后台 IA 已被当前 7 组 39 项导航取代。
- 需要判断“现在是什么样”时，优先读代码，再读本文与 `BACKEND_ADMIN.md`。
