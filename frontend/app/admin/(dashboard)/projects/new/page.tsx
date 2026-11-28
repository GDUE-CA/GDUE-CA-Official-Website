"use client";

/**
 * /admin/projects/new - 新建项目
 * 编辑器在 components/admin/projects/ProjectEditor.tsx（无 projectId = 新建模式）
 */
import { useI18n } from "@/i18n/provider";
import { ProjectEditor } from "@/components/admin/projects/ProjectEditor";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function NewProjectPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.projects.newTitle")} description={t("admin.projects.desc")} />
      <ProjectEditor />
    </div>
  );
}
