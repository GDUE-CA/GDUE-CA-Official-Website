/**
 * 项目版本号：构建期由 NEXT_PUBLIC_APP_VERSION 注入，未注入时回落到本地常量。
 *
 * 后端以 app/core/config.py 的 PROJECT_VERSION 为同一真值源，
 * health 与 FastAPI 元信息均读取该常量；CI 应注入相同的 APP_VERSION。
 */
export const APP_VERSION =
  process.env.NEXT_PUBLIC_APP_VERSION || "v0.6.0";

/** 部署版本（git short sha），与后端 /health 的 git_sha 对齐 */
export const APP_GIT_SHA = process.env.NEXT_PUBLIC_GIT_SHA || "";
