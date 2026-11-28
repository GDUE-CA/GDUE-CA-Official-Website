"use client";

/**
 * /admin/blog/tags - 博客标签管理
 * 页面只做组合；标签 CRUD 在 components/admin/blog/BlogTagsManager.tsx
 */
import { useI18n } from "@/i18n/provider";
import { BlogTagsManager } from "@/components/admin/blog/BlogTagsManager";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function BlogTagsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.blog.tagsTitle")} description={t("admin.blog.tagsDesc")} />
      <BlogTagsManager />
    </div>
  );
}
