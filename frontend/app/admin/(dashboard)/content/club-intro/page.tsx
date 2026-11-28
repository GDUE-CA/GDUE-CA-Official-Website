"use client";

/**
 * /admin/content/club-intro - 社团介绍（Markdown 内容块）
 * 页面只做组合；编辑器在 components/admin/content/ContentBlockEditor.tsx
 */
import { useI18n } from "@/i18n/provider";
import { ContentBlockEditor } from "@/components/admin/content/ContentBlockEditor";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";

export default function ClubIntroPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.content.clubIntroTitle")} description={t("admin.content.clubIntroDesc")} />
      <ContentBlockEditor ck="club_intro" />
    </div>
  );
}
