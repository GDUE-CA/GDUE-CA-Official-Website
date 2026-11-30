import type { Metadata } from "next";
import { Suspense } from "react";
import { ClubApplyReviewManager } from "@/components/admin/clubapply/ClubApplyReviewManager";

export const metadata: Metadata = { title: "社团报名审核" };

/** /admin/club-apply - 社团报名审核页（页面只做组合，业务在组件内） */
export default function AdminClubApplyPage() {
  // ClubApplyReviewManager 使用 useSearchParams（筛选 URL 化），需要 Suspense 边界
  return (
    <Suspense fallback={null}>
      <ClubApplyReviewManager />
    </Suspense>
  );
}
