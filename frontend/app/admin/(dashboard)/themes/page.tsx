"use client";

/**
 * /admin/themes - 界面主题管理
 * 页面只做组合；列表与操作在 components/admin/themes/ThemesManager.tsx
 *
 * 标题改为 HIG 大标题（30px）+ 说明，与其余设置页统一。
 */
import { useI18n } from "@/i18n/provider";
import { ThemesManager } from "@/components/admin/themes/ThemesManager";
import { SettingsPage } from "@/components/ui/hig";

export default function ThemesPage() {
  const { t } = useI18n();
  return (
    <SettingsPage title={t("admin.themes.title")} description={t("admin.themes.desc")}>
      <ThemesManager />
    </SettingsPage>
  );
}
