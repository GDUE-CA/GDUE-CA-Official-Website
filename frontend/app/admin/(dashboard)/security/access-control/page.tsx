"use client";

/**
 * /admin/security/access-control - 访问控制（系统安全）
 * 四个分段：IP 黑名单 ｜ IP 白名单 ｜ 管理员可信 IP ｜ 域名白名单
 * - IP 白/黑名单：复用 IpRulesManager 组件（既有业务逻辑、防自锁保护原样保留）
 * - 管理员可信 IP：管理员账号登录来源白名单（admin_trusted_ips）
 * - 域名白名单：CORS Origins + Allowed Hosts
 * 底层 access_control_rule 表与优先级规则不变：
 *   IP 黑名单(自动+手动) → IP 白名单总控 → Referer 域名校验
 *
 * 外观按 HIG：页面大标题 + 分段控件（segmented control）替代旧的 2px 下划线 Tab。
 */
import { useState, useEffect } from "react";
import { useI18n } from "@/i18n/provider";
import { IpRulesManager } from "@/components/admin/security/IpRulesManager";
import { TrustedAdminIpsPanel } from "@/components/admin/security/TrustedAdminIpsPanel";
import { DomainWhitelistPanel } from "@/components/admin/security/DomainWhitelistPanel";
import { SegmentedControl, SettingsPage } from "@/components/ui/hig";

type Tab = "blacklist" | "whitelist" | "trusted" | "domains";

const TAB_ORDER: Tab[] = ["blacklist", "whitelist", "trusted", "domains"];

export default function AccessControlPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("blacklist");

  // URL ?tab= 深链支持（用 window 读取避免 useSearchParams 的 Suspense 边界要求）
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab");
    if (q && (TAB_ORDER as string[]).includes(q)) {
      setTab(q as Tab);
    }
  }, []);

  const tabs: { key: Tab; label: string }[] = [
    { key: "blacklist", label: t("admin.security.blacklistTitle") },
    { key: "whitelist", label: t("admin.security.whitelistTitle") },
    { key: "trusted", label: t("admin.settings.adminTrustedIpsTitle") },
    { key: "domains", label: t("admin.settings.domainWhitelist") },
  ];

  return (
    <SettingsPage
      title={t("admin.nav.security.access")}
      description={t("admin.security.accessDesc")}
    >
      <div className="-mt-2 space-y-6">
        <SegmentedControl
          value={tab}
          onChange={(next) => setTab(next as Tab)}
          options={tabs.map((tb) => ({ value: tb.key, label: tb.label }))}
          ariaLabel={t("admin.nav.security.access")}
        />

        {tab === "blacklist" && <IpRulesManager type="blacklist" />}
        {tab === "whitelist" && <IpRulesManager type="whitelist" />}
        {tab === "trusted" && <TrustedAdminIpsPanel />}
        {tab === "domains" && <DomainWhitelistPanel />}
      </div>
    </SettingsPage>
  );
}
