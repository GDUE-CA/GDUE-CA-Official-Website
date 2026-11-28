"use client";

/**
 * /setting/display —— 界面与显示（2026-10 合并页，HIG 版）
 *
 * 由四个子模块组成，外层统一由 SettingsPage 承载页面标题与阅读宽度：
 * 外观（色彩模式 / 风格主题 / 字体 / 动效 / 横屏）—— 即时生效
 * 语言与地区（UI 语言 / 时区 / 区域 / 货币）—— 成组保存
 * 所在地区（国家 / 行政区 / 时区）—— 成组保存
 * 日期与时间格式（日历 / 日期 / 时间 / 货币）—— 成组保存
 */
import { DisplayStyleForm } from "@/components/setting/DisplayStyleForm";
import { LocalizationForm } from "@/components/setting/LocalizationForm";
import { RegionForm } from "@/components/setting/RegionForm";
import { RegionalFormatForm } from "@/components/setting/RegionalFormatForm";
import { SettingsPage } from "@/components/ui/hig";
import { useI18n } from "@/i18n/provider";

export default function SettingDisplayPage() {
  const { t } = useI18n();
  return (
    <SettingsPage title={t("setting.tabs.display")}>
      <DisplayStyleForm />
      <LocalizationForm />
      <RegionForm />
      <RegionalFormatForm />
    </SettingsPage>
  );
}
