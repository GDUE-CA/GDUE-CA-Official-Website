"use client";

/**
 * /admin/announcements/home - 主页公告管理
 * 页面只做组合；与信息通知共用 AnnouncementsManager，仅 category 不同
 */
import { Suspense } from "react";
import { useI18n } from "@/i18n/provider";
import { AnnouncementsManager } from "@/components/admin/announcements/AnnouncementsManager";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function HomeAnnouncementsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.announcements.homeTitle")} description={t("admin.announcements.homeDesc")} />
      {/* Manager 使用 useSearchParams（筛选 URL 化），需要 Suspense 边界 */}
      <Suspense fallback={null}>
        <AnnouncementsManager category="home" />
      </Suspense>
    </div>
  );
}
