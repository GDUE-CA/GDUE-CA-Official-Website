"use client";

/**
 * /admin/blog/comments - 评论管理
 * 页面只做组合；列表与操作在 components/admin/blog/CommentsManager.tsx
 */
import { Suspense } from "react";
import { useI18n } from "@/i18n/provider";
import { CommentsManager } from "@/components/admin/blog/CommentsManager";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function BlogCommentsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.comments.title")} description={t("admin.comments.desc")} />
      <Suspense fallback={null}>
        <CommentsManager />
      </Suspense>
    </div>
  );
}
