"use client";

/**
 * /admin/projects - 项目展示管理
 * 页面只做组合；列表与操作在 components/admin/projects/ProjectsManager.tsx
 */
import { Suspense } from "react";
import { useI18n } from "@/i18n/provider";
import { ProjectsManager } from "@/components/admin/projects/ProjectsManager";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function ProjectsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.projects.title")} description={t("admin.projects.desc")} />
      {/* Manager 使用 useSearchParams（筛选 URL 化），需要 Suspense 边界 */}
      <Suspense fallback={null}>
        <ProjectsManager />
      </Suspense>
    </div>
  );
}
