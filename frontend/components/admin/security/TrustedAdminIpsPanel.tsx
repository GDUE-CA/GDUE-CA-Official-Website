"use client";

/**
 * 管理员可信 IP 白名单面板（系统安全 · 访问控制）
 *
 * 从 /admin/settings 基础站点页整体迁移至此，业务逻辑完全不变：
 * - 读取 GET /api/system/settings/admin 的 admin_trusted_ips
 * - 保存 PUT /api/admin/config/admin-trusted-ips（原样提交全部行，
 *   含空行 / # 注释行，过滤与逐行校验由后端完成；非法行整体 400 并返回行号）
 *
 * 外观改为 HIG 分组列表：组标题 + 组内整行 monospace 多行输入 + 组脚注 + 底部保存条。
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { fetchSystemSettings, updateAdminTrustedIps } from "@/lib/api/system";
import {
  SettingsSaveBar,
  SettingsSection,
  TextAreaRow,
} from "@/components/ui/hig";

export function TrustedAdminIpsPanel() {
  const { t } = useI18n();
  const [adminTrustedIpsInput, setAdminTrustedIpsInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await fetchSystemSettings();
        if (!cancelled) setAdminTrustedIpsInput((s.admin_trusted_ips ?? []).join("\n"));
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

  // 原样提交全部行（含空行 / # 注释行），过滤与逐行校验由后端完成；非法行整体 400 并返回行号
  async function saveAdminTrustedIps() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const lines = adminTrustedIpsInput.split("\n");
      const res = await updateAdminTrustedIps(lines);
      setAdminTrustedIpsInput(res.admin_trusted_ips.join("\n"));
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="text-[13px] text-muted-foreground">{t("common.loading")}</div>;
  }

  return (
    <SettingsSection
      title={t("admin.settings.adminTrustedIpsTitle")}
      footer={t("admin.settings.adminTrustedIpsNote")}
    >
      <TextAreaRow
        id="adminTrustedIps"
        label={t("admin.settings.adminTrustedIpsLabel")}
        description={t("admin.settings.adminTrustedIpsDesc")}
        placeholder={t("admin.settings.adminTrustedIpsPlaceholder")}
        value={adminTrustedIpsInput}
        onChange={setAdminTrustedIpsInput}
        rows={8}
        mono
      />
      <SettingsSaveBar
        saving={saving}
        saved={saved}
        savedLabel={t("admin.settings.saved")}
        error={error}
        onSave={saveAdminTrustedIps}
        saveLabel={t("admin.activities.save")}
      />
    </SettingsSection>
  );
}
