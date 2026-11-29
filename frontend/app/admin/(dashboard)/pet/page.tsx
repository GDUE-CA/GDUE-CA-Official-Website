"use client";

/**
 * /admin/pet - 网页桌宠审计。
 * 页面只做组合；列表 / 封禁 / MCP 凭据都在 PetAuditManager。
 */
import { useI18n } from "@/i18n/provider";
import { PetAuditManager } from "@/components/admin/pet/PetAuditManager";
import { PetSettingsManager } from "@/components/admin/pet/PetSettingsManager";

export default function AdminPetPage() {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{zh ? "网页桌宠审计" : "Web Pet Audit"}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {zh
            ? "运营设置：用户只改装扮，行走、大小、提示词、模型和额度在后台统一管理；下方保留问答审计。"
            : "Operations: users only change outfits; walking, size, prompts, model, and quotas are managed here. Audit tools follow below."}
        </p>
      </div>
      <PetSettingsManager />
      <PetAuditManager />
    </div>
  );
}
