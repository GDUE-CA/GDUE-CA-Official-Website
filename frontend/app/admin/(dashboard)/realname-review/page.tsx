import type { Metadata } from "next";
import { Suspense } from "react";
import { RealnameReviewManager } from "@/components/admin/realname/RealnameReviewManager";

export const metadata: Metadata = { title: "实名审核" };

/** /admin/realname-review - 实名申请审核页（页面只做组合，业务在组件内） */
export default function AdminRealnameReviewPage() {
  // RealnameReviewManager 使用 useSearchParams（筛选 URL 化），需要 Suspense 边界
  return (
    <Suspense fallback={null}>
      <RealnameReviewManager />
    </Suspense>
  );
}
