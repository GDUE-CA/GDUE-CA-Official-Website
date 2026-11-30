"use client";

/**
 * 第三方登录渠道配置管理（/admin/oauth）
 * 4 渠道（GitHub/Microsoft/Apple/Google）卡片式表单：
 * 开关 / Client ID / Client Secret（脱敏展示，留空不覆盖，输入明文重新加密）
 * / Redirect URI。对应后端 GET/PUT /api/admin/oauth/channels。
 */
import { useEffect, useState } from "react";
import { useServerFieldErrors } from "@/lib/hooks/useServerFieldErrors";
import { FieldError } from "@/components/ui/field-error";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import RefreshCw from "@/assets/icons/action/refresh-cw.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { adminListOAuthChannels, adminUpdateOAuthChannel } from "@/lib/api/oauth";
import type { OAuthChannel, OAuthProvider } from "@/types/api";

/** 单渠道表单草稿（secret 输入框独立于 channel 数据） */
interface ChannelDraft {
  enabled: boolean;
  client_id: string;
  client_secret: string;
  redirect_uri: string;
}

const PROVIDERS: OAuthProvider[] = ["github", "microsoft", "apple", "google"];

export function OAuthChannelsManager() {
  const { t } = useI18n();
  const [channels, setChannels] = useState<OAuthChannel[]>([]);
  const [drafts, setDrafts] = useState<Record<string, ChannelDraft>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<OAuthProvider | null>(null);
  const [message, setMessage] = useState<{ p: string; ok: boolean; text: string } | null>(null);
  // 多个渠道卡片字段同名：data-field 加渠道前缀（github.client_id），capture 时按当前渠道映射
  const fieldErrors = useServerFieldErrors({ fallback: t("common.error") });
  const fe = fieldErrors.errors;

  async function load() {
    setLoading(true);
    try {
      const list = await adminListOAuthChannels();
      setChannels(list);
      setDrafts(
        Object.fromEntries(
          list.map((c) => [
            c.provider,
            {
              enabled: c.enabled,
              client_id: c.client_id ?? "",
              client_secret: "",
              redirect_uri: c.redirect_uri ?? "",
            },
          ])
        )
      );
    } catch (err) {
      setMessage({ p: "", ok: false, text: err instanceof Error ? err.message : t("common.error") });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function patchDraft(p: OAuthProvider, patch: Partial<ChannelDraft>) {
    setDrafts((d) => ({ ...d, [p]: { ...d[p], ...patch } }));
  }

  async function save(p: OAuthProvider) {
    const draft = drafts[p];
    if (!draft) return;
    setSaving(p);
    setMessage(null);
    fieldErrors.clear();
    try {
      await adminUpdateOAuthChannel(p, {
        enabled: draft.enabled,
        client_id: draft.client_id,
        // secret 留空 = 不覆盖（后端仅收到非空明文才重新加密；此处不传 = 不变）
        ...(draft.client_secret ? { client_secret: draft.client_secret } : {}),
        redirect_uri: draft.redirect_uri,
      });
      setMessage({ p, ok: true, text: t("admin.oauth.saved") });
      await load();
    } catch (err) {
      const banner = fieldErrors.capture(err, {
        fieldMap: {
          client_id: `${p}.client_id`,
          client_secret: `${p}.client_secret`,
          redirect_uri: `${p}.redirect_uri`,
        },
      });
      setMessage(banner ? { p, ok: false, text: banner } : null);
    } finally {
      setSaving(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-72" />
        <div className="space-y-3 pt-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 rounded-lg border border-border/60 p-4">
              <Skeleton className="h-9 w-9 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3.5 w-28" />
                <Skeleton className="h-3 w-48" />
              </div>
              <Skeleton className="h-8 w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" {...fieldErrors.rootProps}>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{t("admin.oauth.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("admin.oauth.subtitle")}</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-4 w-4" />
          {t("common.refresh")}
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {PROVIDERS.map((p) => {
          const ch = channels.find((c) => c.provider === p);
          const draft = drafts[p];
          if (!ch || !draft) return null;
          const msg = message?.p === p ? message : null;
          return (
            <Card key={p}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base capitalize">{p}</CardTitle>
                  {/* 无 Switch 组件：原生 checkbox + accent-primary（与全站一致） */}
                  <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
                    <input
                      type="checkbox"
                      className="size-4 rounded accent-primary cursor-pointer"
                      checked={draft.enabled}
                      onChange={(e) => patchDraft(p, { enabled: e.target.checked })}
                    />
                    {draft.enabled ? t("common.enabled") : t("common.disabled")}
                  </label>
                </div>
                <CardDescription>
                  {ch.has_secret && ch.secret_masked
                    ? `${t("admin.oauth.secretMasked")}：${ch.secret_masked}`
                    : t("admin.oauth.noSecret")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1.5" data-field={`${p}.client_id`}>
                  <Label htmlFor={`${p}-client-id`}>Client ID</Label>
                  <Input
                    id={`${p}-client-id`}
                    aria-invalid={!!fe[`${p}.client_id`]}
                    value={draft.client_id}
                    onChange={(e) => patchDraft(p, { client_id: e.target.value })}
                    placeholder="Client ID"
                    autoComplete="off"
                  />
                  <FieldError>{fe[`${p}.client_id`]}</FieldError>
                </div>
                <div className="space-y-1.5" data-field={`${p}.client_secret`}>
                  <Label htmlFor={`${p}-secret`}>{t("admin.oauth.clientSecret")}</Label>
                  <PasswordInput
                    id={`${p}-secret`}
                    aria-invalid={!!fe[`${p}.client_secret`]}
                    value={draft.client_secret}
                    onChange={(e) => patchDraft(p, { client_secret: e.target.value })}
                    placeholder={
                      ch.has_secret ? t("admin.oauth.secretPlaceholderKeep") : t("admin.oauth.secretPlaceholderSet")
                    }
                    autoComplete="new-password"
                  />
                  <FieldError>{fe[`${p}.client_secret`]}</FieldError>
                </div>
                <div className="space-y-1.5" data-field={`${p}.redirect_uri`}>
                  <Label htmlFor={`${p}-redirect`}>{t("admin.oauth.redirectUri")}</Label>
                  <Input
                    id={`${p}-redirect`}
                    aria-invalid={!!fe[`${p}.redirect_uri`]}
                    value={draft.redirect_uri}
                    onChange={(e) => patchDraft(p, { redirect_uri: e.target.value })}
                    placeholder={`https://<domain>/api/oauth/${p}/callback`}
                    autoComplete="off"
                  />
                  <p className="text-xs text-muted-foreground">{t("admin.oauth.redirectHint")}</p>
                  <FieldError>{fe[`${p}.redirect_uri`]}</FieldError>
                </div>

                {msg && (
                  <p className={`text-sm px-3 py-2 rounded-md ${msg.ok ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10" : "text-destructive bg-destructive/10"}`}>
                    {msg.text}
                  </p>
                )}

                <Button size="sm" onClick={() => save(p)} disabled={saving === p}>
                  {saving === p && <Loader2 className="h-4 w-4 animate-spin" />}
                  {t("common.save")}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
