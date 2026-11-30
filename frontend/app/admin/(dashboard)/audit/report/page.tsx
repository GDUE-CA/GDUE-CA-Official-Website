import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportAuditManager } from "@/components/admin/audit/ReportAuditManager";

export const metadata: Metadata = { title: "举报审核" };

/** /admin/audit/report - 举报审核子页面（归属审核中心菜单，review.reports 权限） */
export default function AdminReportAuditPage() {
  // ReportAuditManager 使用 useSearchParams（筛选 URL 化），需 Suspense 边界
  return (
    <Suspense fallback={null}>
      <ReportAuditManager />
    </Suspense>
  );
}
