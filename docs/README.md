# GDUE-CA 官网文档中心

> 最后核对：2026-11-29。核对方式：阅读 `frontend/`、`backend/` 实际代码，并运行 `frontend/scripts/check-i18n-keys.mjs`。
> 本文是**文档入口**；项目启动、环境变量、部署总说明仍以根 `README.md` / `README.en.md` 为准。

## 一、当前真正在推进的三条线

| 主线 | 当前状态（以代码为准） | 先看哪份文档 |
| --- | --- | --- |
| AI 网页桌宠 | 前后端主体均已落地（`PetLayer`/`PetCard`/`PetPanels` + `/admin/pet`），当前为未提交状态；剩 13 语种文案、迁移核对与完整验收 | [AI_PET.md](AI_PET.md) |
| 后端功能与后台布局 / 人机交互 | 后台导航已重组为 7 组 39 项（系统组新增“网页桌宠审计”）；大量后台页面与管理器仍在未提交修改中；旧 26 页 IA 报告已不适用 | [BACKEND_ADMIN.md](BACKEND_ADMIN.md) |
| 13 语种 i18n 补齐 | 13 个 locale、3026 个 key；`ko-kr` 自有译文 93%，`en-us` 按设计只存差异（3.6%），其余语种 100% | [I18N_STATUS.md](I18N_STATUS.md)、[I18N_GUIDELINES.md](I18N_GUIDELINES.md) |

## 二、文档分层

### 1. 现行文档（改动必须同步代码）

| 文档 | 用途 |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 当前技术栈、目录、前后端分层、数据与安全底座、常用命令 |
| [BACKEND_ADMIN.md](BACKEND_ADMIN.md) | 后端模块地图、后台 7 组导航、路由守卫、交互约定 |
| [AI_PET.md](AI_PET.md) | AI 桌宠现状、代码地图、接口、额度/安全、素材授权、下一步 |
| [I18N_GUIDELINES.md](I18N_GUIDELINES.md) | 13 语种翻译规范、术语、回退链、key 规范 |
| [I18N_STATUS.md](I18N_STATUS.md) | 当前覆盖率、缺口、检查命令与操作禁忌 |
| [STUDENT_ID.md](STUDENT_ID.md) | 11 位学号规则、硬校验与提示、生效接口 |
| [DEPLOY_OPS.md](DEPLOY_OPS.md) | 部署运维参考；版本号可能滞后，执行前对照 `site.ps1` 与 `.env.example` |
| [BREAK_GLASS_OPS.md](BREAK_GLASS_OPS.md) | Break-Glass 应急账号运维手册 |
| [pet-web/网页AI桌宠-需求记录.md](pet-web/网页AI桌宠-需求记录.md) | 桌宠需求冻结记录，保留原始需求，不当作实现进度 |
| [UPSTREAM_REFERENCE_NOTES.md](UPSTREAM_REFERENCE_NOTES.md) | 上游仓库阅读笔记与授权边界 |

### 2. 参考资料（可读，不作为验收依据）

- `SPEC.md`：2026-10 的工程愿景/规范，仍有设计理念参考价值；技术栈与语言数量已与当前代码有偏差，顶部已加历史提示。
- `upstream-comparison/官网与上游三站对比-2026-11-28.html`：上游站点对比快照。
- `archive/`：历史报告与旧规范，见 [archive/README.md](archive/README.md)。

### 3. 项目入口与法务文件（不要移动）

- 根目录：`README.md`、`README.en.md`、`CONTRIBUTING.md`、`CONTRIBUTING-ZH.md`、`COPYRIGHT.md`、`COPYRIGHT.en.md`、`LICENSE`、`LICENSE-ZH.md`。
- 素材授权：`frontend/public/coopanion/LICENSE`、`THIRD_PARTY_NOTICES.md`。CrossPet 静态帧与 `public/pets/` 已清理。

## 三、维护约定

- 写文档前先读代码；状态类描述要注明核对日期。
- 同一事实只保留一个权威出处：架构看 `ARCHITECTURE.md`，后台 IA 看 `BACKEND_ADMIN.md`，桌宠看 `AI_PET.md`，翻译规范看 `I18N_GUIDELINES.md`。
- 过时文档不直接删除，移入 `archive/` 并在归档索引里写明“为什么过时、被谁取代”。
- 不把未验证的迁移状态写成既成事实。例如 `0011_pet_web.py` 已存在，但开发库是否已执行需单独核对。
