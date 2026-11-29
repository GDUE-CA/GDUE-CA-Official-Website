"use client";

/**
 * /admin/friends - 友链管理
 * 页面只做组合；列表与编辑在 components/admin/friends/FriendsManager.tsx
 */
import { Suspense } from "react";
import { useI18n } from "@/i18n/provider";
import { FriendsManager } from "@/components/admin/friends/FriendsManager";

export default function AdminFriendsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t("admin.friends.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("admin.friends.desc")}</p>
      </div>
      <Suspense fallback={null}>
        <FriendsManager />
      </Suspense>
    </div>
  );
}
