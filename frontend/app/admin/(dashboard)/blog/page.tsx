"use client";

/**
 * /admin/blog - 博客文章管理
 * 页面只做组合；列表与操作在 components/admin/blog/BlogManager.tsx
 */
import { useI18n } from "@/i18n/provider";
import { BlogManager } from "@/components/admin/blog/BlogManager";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function BlogPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.blog.title")} description={t("admin.blog.desc")} />
      <BlogManager />
    </div>
  );
}
