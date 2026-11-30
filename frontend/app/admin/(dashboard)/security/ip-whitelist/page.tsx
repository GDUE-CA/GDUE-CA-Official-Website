"use client";

/**
 * /admin/security/ip-whitelist - IP 白名单管理
 * 可信 IP 豁免网络层限制；可选绑定账号实现自动登录（opt-in）
 */
import { Suspense } from "react";
import { IpRulesManager } from "@/components/admin/security/IpRulesManager";

export default function IpWhitelistPage() {
  // IpRulesManager 使用 useSearchParams（筛选 URL 化），需 Suspense 边界
  return (
    <Suspense fallback={null}>
      <IpRulesManager type="whitelist" />
    </Suspense>
  );
}
