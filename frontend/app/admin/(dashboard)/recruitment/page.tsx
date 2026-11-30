"use client";

/**
 * /admin/recruitment - 招新管理
 * 页面只做组合；双 Tab 业务组件在 components/admin/recruitment/RecruitmentManager.tsx
 */
import { Suspense } from "react";
import { useI18n } from "@/i18n/provider";
import { RecruitmentManager } from "@/components/admin/recruitment/RecruitmentManager";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function RecruitmentPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.recruitment.title")} description={t("admin.recruitment.desc")} />
      {/* 双 Tab 都做了筛选 URL 化，需要 Suspense 边界 */}
      <Suspense fallback={null}>
        <RecruitmentManager />
      </Suspense>
    </div>
  );
}
