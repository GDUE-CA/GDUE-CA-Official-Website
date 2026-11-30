import type { Metadata } from "next";
import { Suspense } from "react";
import { AuditLogsManager } from "@/components/admin/audit/AuditLogsManager";

export const metadata: Metadata = { title: "操作日志" };

/** /admin/audit-logs - 操作日志检索页（页面只做组合，业务在组件内） */
export default function AdminAuditLogsPage() {
  // AuditLogsManager 使用 useSearchParams（筛选 URL 化），需要 Suspense 边界
  return (
    <Suspense fallback={null}>
      <AuditLogsManager />
    </Suspense>
  );
}
