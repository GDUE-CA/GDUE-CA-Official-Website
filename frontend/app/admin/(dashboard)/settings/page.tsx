"use client";

/**
 * /admin/settings - 系统设置 · 基础站点
 *
 * 按苹果 HIG（Grouped Settings）重排内容区：分组列表 + 开关 / 分段控件 / 选择器 / 表单行，
 * 左侧菜单与右侧内容这一层框架不动，只替换每一块设置内部控件形态。
 *
 * 仅保留站点基础配置：
 *   社团报名签到 / 系统时区 / 全局登录空闲超时 / 后端日志语言 / 站点信息 / 数据库维护
 *
 * 安全类配置在【系统安全 · 访问控制】/admin/security/access-control：
 *   IP 黑名单、管理员可信 IP 白名单、域名白名单（CORS Origins / Allowed Hosts）
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { notify } from "@/components/ui/notice";
import { Button } from "@/components/ui/button";
import { TimezoneSelect } from "@/components/layout/TimezoneSelect";
import {
  Notice,
  PickerFrame,
  SegmentedControl,
  SelectControl,
  SettingsPage,
  SettingsRow,
  SettingsSaveBar,
  SettingsSection,
  Switch,
  TextAreaRow,
  TextFieldRow,
} from "@/components/ui/hig";
import { fetchSystemSettings, updateSystemSettings } from "@/lib/api/system";
import type { SystemSettings } from "@/types/api";
import {
  notifyBackgroundTaskSubmitted,
  submitDbExport,
} from "@/lib/api/backgroundTasks";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import { DbBackupList } from "@/components/admin/settings/DbBackupList";
import { useServerFieldErrors } from "@/lib/hooks/useServerFieldErrors";

export default function AdminSettingsPage() {
  const { t } = useI18n();
  const [siteName, setSiteName] = useState("");
  const [footer, setFooter] = useState("");
  const [clubCheckinOpen, setClubCheckinOpen] = useState(false);
  const [systemTimezone, setSystemTimezone] = useState("Asia/Shanghai");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [siteSaved, setSiteSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldErrors = useServerFieldErrors<"site_name" | "footer">({
    fallback: t("admin.settings.saveError"),
  });
  const fe = fieldErrors.errors;

  // 会话超时
  const [sessionTimeout, setSessionTimeout] = useState(30);
  const SESSION_TIMEOUT_OPTIONS = [1, 2, 5, 10, 15, 20, 30, 60, 120];

  // 后端日志语言：auto（跟随机器显示语言）/ zh / en；保存后后端即时切换，无需重启
  const [logLanguage, setLogLanguage] = useState("auto");

  // SMTP/邮件通道配置状态（false 时页面顶部展示警示条）
  const [mailChannelConfigured, setMailChannelConfigured] = useState(true);

  // 数据库导出（后台异步任务）
  const [exporting, setExporting] = useState(false);
  const [exportSubmitted, setExportSubmitted] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [backupListTick, setBackupListTick] = useState(0);

  async function runDbExport() {
    if (exporting) return;
    setExporting(true);
    setExportSubmitted(false);
    setExportError(null);
    try {
      await submitDbExport();
      notifyBackgroundTaskSubmitted();
      setExportSubmitted(true);
      setBackupListTick((n) => n + 1);
      setTimeout(() => setBackupListTick((n) => n + 1), 3000);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  }

  async function refresh() {
    setLoading(true);
    try {
      const s: SystemSettings = await fetchSystemSettings();
      setSiteName(s.site_name ?? "");
      setFooter(s.footer ?? "");
      setClubCheckinOpen(!!s.club_checkin_open);
      setSystemTimezone(s.sys_default_timezone ?? "Asia/Shanghai");
      setSessionTimeout(s.session_idle_timeout_minutes ?? 30);
      setLogLanguage(
        s.sys_log_language === "zh" || s.sys_log_language === "en" ? s.sys_log_language : "auto"
      );
      setMailChannelConfigured(s.mail_channel_configured !== false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    refresh();
  }, []);

  async function toggleClubCheckin(next: boolean) {
    try {
      await updateSystemSettings({ club_checkin_open: next });
      setClubCheckinOpen(next);
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    }
  }

  async function changeSystemTimezone(tz: string) {
    try {
      const tzValue = tz === "auto" ? "Asia/Shanghai" : tz;
      const res = await updateSystemSettings({ sys_default_timezone: tzValue });
      setSystemTimezone(res.sys_default_timezone ?? "Asia/Shanghai");
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    }
  }

  async function changeSessionTimeout(next: string) {
    const minutes = parseInt(next, 10);
    setSessionTimeout(minutes);
    try {
      await updateSystemSettings({ session_idle_timeout_minutes: minutes });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    }
  }

  async function changeLogLanguage(next: string) {
    if (next === logLanguage) return;
    try {
      await updateSystemSettings({ sys_log_language: next });
      setLogLanguage(next);
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    }
  }

  async function saveSiteInfo() {
    setSaving(true);
    setError(null);
    setSiteSaved(false);
    try {
      await updateSystemSettings({
        site_name: siteName,
        footer: footer || null,
      });
      setSiteSaved(true);
      setTimeout(() => setSiteSaved(false), 2500);
    } catch (e) {
      setError(fieldErrors.capture(e));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="text-[13px] text-muted-foreground">{t("common.loading")}</div>;
  }

  const timeoutOptions = SESSION_TIMEOUT_OPTIONS.map((v) => ({
    value: String(v),
    label: `${v} ${t("admin.settings.sessionIdleTimeoutMinutes")}`,
  }));

  return (
    <SettingsPage title={t("admin.settings.title")}>
      {!mailChannelConfigured && (
        <Notice>
          <span className="font-semibold">{t("admin.settings.mailNotConfigured")}</span>
          <br />
          {t("admin.settings.mailNotConfiguredDesc")}
        </Notice>
      )}

      <SettingsSection title={t("admin.settings.groupSite")}>
        <SettingsRow
          label={t("admin.settings.clubCheckin")}
          description={t("admin.settings.clubCheckinDesc")}
          control={
            <Switch
              checked={clubCheckinOpen}
              onChange={toggleClubCheckin}
              label={t("admin.settings.clubCheckin")}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title={t("admin.settings.groupRegion")}>
        <SettingsRow
          label={t("admin.settings.systemTimezone")}
          description={t("admin.settings.systemTimezoneDesc")}
          control={
            <PickerFrame>
              <TimezoneSelect
                className="h-9 w-full max-w-[260px] appearance-none truncate rounded-lg bg-transparent pl-2 pr-7 text-right text-[15px] font-medium text-sky-600 outline-none transition-colors hover:text-sky-700 focus-visible:ring-2 focus-visible:ring-ring dark:text-sky-400"
                value={systemTimezone}
                onChange={changeSystemTimezone}
              />
            </PickerFrame>
          }
        />
        <SettingsRow
          label={t("admin.settings.sessionIdleTimeout")}
          description={t("admin.settings.sessionIdleTimeoutNote")}
          control={
            <SelectControl
              value={String(sessionTimeout)}
              onChange={changeSessionTimeout}
              options={timeoutOptions}
              ariaLabel={t("admin.settings.sessionIdleTimeout")}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title={t("admin.settings.groupLogs")} footer={t("admin.settings.logLanguageNote")}>
        <div className="px-4 py-3.5">
          <div className="text-[15px] font-medium leading-snug text-foreground">
            {t("admin.settings.logLanguageTitle")}
          </div>
          <div className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
            {t("admin.settings.logLanguageDesc")}
          </div>
          <div className="mt-3">
            <SegmentedControl
              ariaLabel={t("admin.settings.logLanguageTitle")}
              value={logLanguage}
              onChange={changeLogLanguage}
              options={[
                { value: "auto", label: t("admin.settings.logLangAuto") },
                { value: "zh", label: t("admin.settings.logLangZh") },
                { value: "en", label: t("admin.settings.logLangEn") },
              ]}
            />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title={t("admin.settings.siteInfo")}>
        <TextFieldRow
          id="siteName"
          label={t("admin.settings.siteName")}
          value={siteName}
          onChange={setSiteName}
          maxLength={128}
          field="site_name"
          error={fe.site_name}
        />
        <TextAreaRow
          id="footer"
          label={t("admin.settings.footer")}
          value={footer}
          onChange={setFooter}
          rows={2}
          field="footer"
          error={fe.footer}
        />
        <SettingsSaveBar
          saving={saving}
          saved={siteSaved && !error}
          savedLabel={t("admin.settings.saved")}
          error={error}
          onSave={saveSiteInfo}
          saveLabel={t("common.save")}
        />
      </SettingsSection>

      <SettingsSection title={t("admin.settings.dbMaintenanceTitle")} footer={t("admin.settings.dbExportNote")}>
        <SettingsRow
          label={t("admin.settings.dbMaintenanceTitle")}
          description={t("admin.settings.dbMaintenanceDesc")}
          control={
            <Button size="sm" variant="outline" onClick={runDbExport} disabled={exporting}>
              {exporting && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("admin.settings.dbExportButton")}
            </Button>
          }
        />
        {exportSubmitted && (
          <div className="px-4 pb-3 text-[13px] text-emerald-600">
            {t("admin.settings.dbExportSubmitted")}
          </div>
        )}
        {exportError && (
          <div className="mx-4 mb-3 rounded-[10px] bg-destructive/10 px-3 py-2 text-[13px] text-destructive">
            {exportError}
          </div>
        )}
        <div id="db-maintenance" className="border-t border-border/45 px-4 py-3">
          <DbBackupList refreshTick={backupListTick} />
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
