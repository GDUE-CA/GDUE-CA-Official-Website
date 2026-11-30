"use client";

/**
 * /admin/security/ip-blacklist - IP 黑名单管理
 * 违规原因 + 封禁时长（临时倒计时 / 永久）；前端弹窗展示
 */
import { Suspense } from "react";
import { IpRulesManager } from "@/components/admin/security/IpRulesManager";

export default function IpBlacklistPage() {
  // IpRulesManager 使用 useSearchParams（筛选 URL 化），需 Suspense 边界
  return (
    <Suspense fallback={null}>
      <IpRulesManager type="blacklist" />
    </Suspense>
  );
}
