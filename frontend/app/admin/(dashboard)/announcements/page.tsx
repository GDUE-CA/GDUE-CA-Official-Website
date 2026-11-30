"use client";

/**
 * /admin/announcements - 首页公告管理
 * 页面只做组合；列表与表单在 components/admin/announcements/AnnouncementsManager.tsx
 *
 * 标题区统一 HIG Large Title（AdminPageHeader），新增按钮由 Manager 的工具栏承载。
 */
import { Suspense } from "react";
import { useI18n } from "@/i18n/provider";
import { AnnouncementsManager } from "@/components/admin/announcements/AnnouncementsManager";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function AnnouncementsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-5">
      <AdminPageHeader
        title={t("admin.announcements.title")}
        description={t("admin.announcements.desc")}
      />
      {/* Manager 使用 useSearchParams（筛选 URL 化），需要 Suspense 边界 */}
      <Suspense fallback={null}>
        <AnnouncementsManager category="homepage" />
      </Suspense>
    </div>
  );
}
