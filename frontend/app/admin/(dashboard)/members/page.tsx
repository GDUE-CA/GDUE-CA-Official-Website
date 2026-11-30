"use client";

/**
 * /admin/members - 成员管理
 * 页面只做组合；列表与表单在 components/admin/members/MembersManager.tsx
 */
import { Suspense } from "react";
import { useI18n } from "@/i18n/provider";
import { MembersManager } from "@/components/admin/members/MembersManager";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function MembersPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.members.title")} description={t("admin.members.desc")} />
      {/* MembersManager 使用 useSearchParams（筛选 URL 化），需要 Suspense 边界 */}
      <Suspense fallback={null}>
        <MembersManager />
      </Suspense>
    </div>
  );
}
