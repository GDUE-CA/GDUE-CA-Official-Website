"use client";

/**
 * 域名白名单面板（系统安全 · 访问控制）
 *
 * 从 /admin/settings 基础站点页整体迁移至此，业务逻辑完全不变：
 * - CORS Origins / Allowed Hosts 每行一条，随文本原样提交，
 *   后端逐行校验，非法行整体 400；
 * - PUT /api/system/settings 为部分更新，本面板仅提交这两个字段。
 *
 * 外观改为 HIG 分组列表：两行 monospace 多行输入 + 字段级错误 + 底部保存条。
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { fetchSystemSettings, updateSystemSettings } from "@/lib/api/system";
import { useServerFieldErrors } from "@/lib/hooks/useServerFieldErrors";
import {
  SettingsSaveBar,
  SettingsSection,
  TextAreaRow,
} from "@/components/ui/hig";

/** 后端请求体字段名（data-field 对位，与 1001 data.errors[].field 一致） */
type DomainField =
  | "cors_origins" | "allowed_hosts";

export function DomainWhitelistPanel() {
  const { t } = useI18n();
  const [corsOrigins, setCorsOrigins] = useState("");
  const [allowedHosts, setAllowedHosts] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldErrors = useServerFieldErrors<DomainField>({ fallback: t("admin.settings.saveError") });
  const fe = fieldErrors.errors;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await fetchSystemSettings();
        if (cancelled) return;
        setCorsOrigins((s.cors_origins ?? []).join("\n"));
        setAllowedHosts((s.allowed_hosts ?? []).join("\n"));
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Load failed");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function saveSettings() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const corsList = corsOrigins.split("\n").map((s) => s.trim()).filter(Boolean);
      const hostsList = allowedHosts.split("\n").map((s) => s.trim()).filter(Boolean);
      await updateSystemSettings({
        cors_origins: corsList,
        allowed_hosts: hostsList,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(fieldErrors.capture(e));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="text-[13px] text-muted-foreground">{t("common.loading")}</div>;
  }

  return (
    <SettingsSection
      title={t("admin.settings.domainWhitelist")}
      footer={t("admin.settings.domainWhitelistDesc")}
    >
      <div {...fieldErrors.rootProps}>
        <TextAreaRow
          id="corsOrigins"
          label="CORS Origins"
          description={t("admin.settings.domainWhitelistPlaceholder")}
          value={corsOrigins}
          onChange={setCorsOrigins}
          rows={3}
          mono
          field="cors_origins"
          error={fe.cors_origins}
        />
        <TextAreaRow
          id="allowedHosts"
          label="Allowed Hosts"
          description="如：www.gdueca.com"
          value={allowedHosts}
          onChange={setAllowedHosts}
          rows={3}
          mono
          field="allowed_hosts"
          error={fe.allowed_hosts}
        />
      </div>
      <SettingsSaveBar
        saving={saving}
        saved={saved}
        savedLabel={t("admin.settings.saved")}
        error={error}
        onSave={saveSettings}
        saveLabel={t("admin.activities.save")}
      />
    </SettingsSection>
  );
}
