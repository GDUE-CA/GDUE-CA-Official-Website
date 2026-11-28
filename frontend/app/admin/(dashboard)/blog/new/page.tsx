"use client";

/**
 * /admin/blog/new - 新建博客文章
 * 页面只做组合；编辑器在 components/admin/blog/BlogEditor.tsx
 */
import { useI18n } from "@/i18n/provider";
import { BlogEditor } from "@/components/admin/blog/BlogEditor";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function NewBlogPostPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.blog.newTitle")} description={t("admin.blog.newDesc")} />
      <BlogEditor />
    </div>
  );
}
