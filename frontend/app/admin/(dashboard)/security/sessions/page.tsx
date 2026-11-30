"use client";

/**
 * /admin/security/sessions - 在线会话面板
 *
 * 会话数据来自 backend/login_sessions（登录落库 + 滑动续期），
 * 因此这里展示的是「真实仍有效的设备」，不是统计推算出来的在线人数。
 * 逻辑全部在 SessionsManager（含 URL 筛选、分页、强制下线确认）。
 */
import { Suspense } from "react";
import { SessionsManager } from "@/components/admin/security/SessionsManager";

export default function SessionsPage() {
  // 页面内使用 useSearchParams（筛选/页码 URL 化），需要 Suspense 边界
  return (
    <Suspense fallback={null}>
      <SessionsManager />
    </Suspense>
  );
}
