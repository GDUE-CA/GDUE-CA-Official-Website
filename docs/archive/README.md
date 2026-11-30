# 历史归档

> 这里放**不再作为当前验收依据**的文档和审计快照。保留原文，避免丢失决策过程。
> 需要看“现在是什么样”，回到 [../README.md](../README.md)、[../ARCHITECTURE.md](../ARCHITECTURE.md)、[../BACKEND_ADMIN.md](../BACKEND_ADMIN.md)。

## 为什么归档

| 文档 | 归档原因 | 被谁取代 |
| --- | --- | --- |
| `ADMIN_UI_REPORT.md` | 记录的是 2026-10 的 26 页后台 IA；当前已是 7 组 39 项导航，页面也在改 | `docs/BACKEND_ADMIN.md` |
| `SPEC.md`（仍在 `docs/` 根，未移动） | 自称“唯一真值源”，但技术栈/语言数量/实现状态与当前代码有偏差；保留作工程理念参考 | `docs/ARCHITECTURE.md` + 根 `README.md` |
| `refactor-standard-spec.md` | v0.5.2 重构定稿，描述的是当时的结构与视觉整改 | `docs/ARCHITECTURE.md` + 当前代码 |
| `icon-vectorization-exec.md` | 图标矢量化专项执行记录，任务已完成 | 当前 `frontend/assets/icons` |
| `ANNOUNCEMENT_MEDIA_PREVIEW_SELECTION.md` | 公告多媒体预览的组件选型记录 | 当前公告实现 |
| `ANNOUNCEMENT_MEDIA_PREVIEW_COMPAT_REPORT.md` | 当时的兼容性实测报告 | 当前公告实现 + 新测试 |
| `audits/健康度复审报告-2026-11-24.html` | 审计快照 | 最新审计报告/当前代码 |
| `audits/全栈健康审计报告-2026-11-28.html` | 审计快照 | 最新审计报告/当前代码 |
| `audits/后台管理对比报告-2026-11-29.html` | 对比快照；后台仍在改 | `docs/BACKEND_ADMIN.md` |

## 使用规则

- 归档文档里的“当前”“最终”“唯一真值源”等措辞，只代表写作当时。
- 不要依据归档文档直接改代码；先核对工作区代码与最新迁移。
- 归档文档可以引用，但新文档不要把它当作权威来源。
