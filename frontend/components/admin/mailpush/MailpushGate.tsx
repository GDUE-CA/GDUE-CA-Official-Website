"use client";

/**
 * /admin/mailpush 邮件与推送门禁页（V0.5.5 §3.3）
 *
 * 门禁状态完全跟随后端 SystemSetting.mail_system_ready（公开接口读取）：
 * - false（默认）：分组列表上方警示块（Notice）+ 空态；
 * - true：中性占位（邮件业务在后续版本接入）。
 * 禁止前端写死永久禁用；接口失败时按默认 false 处理。
 *
 * 外观按 HIG：页面大标题 + 同宽圆角提示块 + 分组列表空态行。
 */
import { useEffect, useState } from "react";
import Mail from "@/assets/icons/status/mail.svg";
import { useI18n } from "@/i18n/provider";
import { fetchPublicSettings } from "@/lib/api/system";
import { Notice, SettingsPage, SettingsSection } from "@/components/ui/hig";

export function MailpushGate() {
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    fetchPublicSettings()
      .then((s) => setReady(s.mail_system_ready))
      .catch(() => setReady(false))
      .finally(() => setLoaded(true));
  }, []);

  return (
    <SettingsPage title={t("admin.mailpush.title")}>
      {loaded && !ready && <Notice>{t("admin.mailpush.warning")}</Notice>}

      <SettingsSection>
        <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <Mail className="h-7 w-7" />
          </div>
          <h2 className="mb-2 text-[17px] font-semibold">
            {ready ? t("admin.mailpush.ready") : t("admin.mailpush.empty")}
          </h2>
          <p className="max-w-md text-[13px] leading-relaxed text-muted-foreground">
            {ready ? t("admin.mailpush.readyHint") : t("admin.mailpush.emptyHint")}
          </p>
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}
