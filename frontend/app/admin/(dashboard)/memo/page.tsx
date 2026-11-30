"use client";
/**
 * /admin/memo - 后台 Memo 管理页
 *
 * 标题改为 HIG 大标题（30px）+ 说明，与其余设置页统一；列表逻辑在 MemoManager。
 */
import { Suspense } from "react";
import { useI18n } from "@/i18n/provider";
import { MemoManager } from "@/components/admin/memo/MemoManager";
import { SettingsPage } from "@/components/ui/hig";

export default function AdminMemoPage() {
  const { t } = useI18n();
  return (
    <SettingsPage
      title={t("admin.modules.memo.title")}
      description={t("admin.modules.memo.desc")}
    >
      <Suspense fallback={null}>
        <MemoManager />
      </Suspense>
    </SettingsPage>
  );
}
