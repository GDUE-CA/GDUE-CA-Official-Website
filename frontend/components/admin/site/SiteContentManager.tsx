"use client";

/**
 * SiteContentManager - 全站可运营内容后台编辑（V0.8）
 *
 * 一份 site_config JSON 驱动：品牌标识、页脚邮箱 / 地址 / GitHub / QQ / 微信、
 * 版权与维护说明、关于页时间线 / 部门 / 老师 / 荣誉 / 联系方式。
 * 前台不再写死这些内容；保存后 60 秒内自动刷新（公开接口带短缓存）。
 */
import { useEffect, useState } from "react";
import Save from "@/assets/icons/action/save.svg";
import RotateCcw from "@/assets/icons/action/rotate-ccw.svg";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/provider";
import {
  adminGetSiteConfig,
  adminResetSiteConfig,
  adminUpdateSiteConfig,
  EMPTY_SITE_CONFIG,
} from "@/lib/api/site";
import { locales, localeDisplayName, type Locale } from "@/lib/i18n";
import type { SiteAbout, SiteConfig } from "@/types/api";
import { cn } from "@/lib/utils";
import { SegmentedControl } from "@/components/ui/hig";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import { Skeleton } from "@/components/ui/skeleton";

type Tab = "brand" | "footer" | "about";

function cloneEmpty(): SiteConfig {
  return JSON.parse(JSON.stringify(EMPTY_SITE_CONFIG)) as SiteConfig;
}

/** 单语种文本框：顶层语言选择器统一控制，避免表单过长。 */
function I18nInput({
  label,
  value,
  language,
  placeholder,
  onChange,
  textarea = false,
  rows = 3,
}: {
  label: string;
  value: Record<string, string> | undefined;
  language: string;
  placeholder?: string;
  onChange: (next: Record<string, string>) => void;
  textarea?: boolean;
  rows?: number;
}) {
  const current = value?.[language] ?? "";
  const fallback = value?.["zh-cn"] || value?.["en-gb"] || "";
  const handle = (next: string) => onChange({ ...(value ?? {}), [language]: next });
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {textarea ? (
        <Textarea
          value={current}
          rows={rows}
          placeholder={fallback || placeholder}
          onChange={(e) => handle(e.target.value)}
        />
      ) : (
        <Input
          value={current}
          placeholder={fallback || placeholder}
          onChange={(e) => handle(e.target.value)}
        />
      )}
    </div>
  );
}

export function SiteContentManager() {
  const { t } = useI18n();
  const [data, setData] = useState<SiteConfig>(cloneEmpty);
  const [aboutJson, setAboutJson] = useState("{}");
  const [tab, setTab] = useState<Tab>("brand");
  const [language, setLanguage] = useState<string>("zh-cn");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function applyConfig(next: SiteConfig) {
    setData(next);
    setAboutJson(JSON.stringify(next.about, null, 2));
  }

  useEffect(() => {
    let cancelled = false;
    adminGetSiteConfig()
      .then((next) => {
        if (!cancelled) {
          applyConfig(next);
          setLoading(false);
        }
      })
      .catch((e: Error) => {
        if (!cancelled) {
          setError(t("admin.siteContent.loadFailed"));
          setLoading(false);
          console.error(e);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  async function handleSave() {
    setMessage(null);
    setError(null);
    let about: SiteAbout;
    try {
      const parsed = JSON.parse(aboutJson) as SiteAbout;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not object");
      about = parsed;
    } catch {
      setError(t("admin.siteContent.invalidJson"));
      setTab("about");
      return;
    }

    setSaving(true);
    try {
      const payload: SiteConfig = {
        brand: data.brand,
        footer: data.footer,
        about,
      };
      const next = await adminUpdateSiteConfig(payload);
      applyConfig(next);
      setMessage(t("admin.siteContent.saved"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const [resetOpen, setResetOpen] = useState(false);

  async function handleReset() {
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const next = await adminResetSiteConfig();
      applyConfig(next);
      setMessage(t("admin.siteContent.resetDone"));
      setResetOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reset failed");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-80" />
        <div className="space-y-3 pt-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2 rounded-lg border border-border/60 p-4">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-9 w-full" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const tabs: { key: Tab; label: string }[] = [
    { key: "brand", label: t("admin.siteContent.brand") },
    { key: "footer", label: t("admin.siteContent.footer") },
    { key: "about", label: t("admin.siteContent.about") },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t("admin.siteContent.title")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t("admin.siteContent.desc")}</p>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="site-content-language" className="shrink-0 text-xs text-muted-foreground">
            {t("admin.siteContent.language")}
          </Label>
          <select
            id="site-content-language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="h-9 rounded-xl border border-border/70 bg-card/60 px-3 text-sm outline-none backdrop-blur-md focus:ring-2 focus:ring-ring"
          >
            {locales.map((loc) => (
              <option key={loc} value={loc}>
                {localeDisplayName(loc as Locale)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {(message || error) && (
        <div
          className={cn(
            "rounded-2xl border px-4 py-3 text-sm",
            error
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          )}
        >
          {error || message}
        </div>
      )}

      <SegmentedControl
        value={tab}
        onChange={(next) => setTab(next as Tab)}
        options={tabs.map((item) => ({ value: item.key, label: item.label }))}
        ariaLabel={t("admin.siteContent.title")}
        className="max-w-md"
      />

      {tab === "brand" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("admin.siteContent.brand")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <I18nInput
              label={t("admin.siteContent.name")}
              value={data.brand.name}
              language={language}
              onChange={(name) => setData({ ...data, brand: { ...data.brand, name } })}
            />
            <div className="space-y-2">
              <Label htmlFor="brand-short-name">{t("admin.siteContent.shortName")}</Label>
              <Input
                id="brand-short-name"
                value={data.brand.short_name}
                onChange={(e) => setData({ ...data, brand: { ...data.brand, short_name: e.target.value } })}
              />
            </div>
            <I18nInput
              label={t("admin.siteContent.tagline")}
              value={data.brand.tagline}
              language={language}
              onChange={(tagline) => setData({ ...data, brand: { ...data.brand, tagline } })}
            />
            <I18nInput
              label={t("admin.siteContent.parentOrg")}
              value={data.brand.parent_organization}
              language={language}
              onChange={(parent_organization) =>
                setData({ ...data, brand: { ...data.brand, parent_organization } })
              }
            />
            <div className="space-y-2">
              <Label htmlFor="brand-logo-text">{t("admin.siteContent.logoText")}</Label>
              <Input
                id="brand-logo-text"
                value={data.brand.logo_text}
                maxLength={4}
                onChange={(e) => setData({ ...data, brand: { ...data.brand, logo_text: e.target.value } })}
              />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="brand-logo-url">{t("admin.siteContent.logoUrl")}</Label>
              <Input
                id="brand-logo-url"
                value={data.brand.logo_url ?? ""}
                placeholder="https://…"
                onChange={(e) =>
                  setData({ ...data, brand: { ...data.brand, logo_url: e.target.value || null } })
                }
              />
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="brand-repo-url">{t("admin.siteContent.repoUrl")}</Label>
              <Input
                id="brand-repo-url"
                value={data.brand.repo_url ?? ""}
                placeholder="https://github.com/…"
                onChange={(e) =>
                  setData({ ...data, brand: { ...data.brand, repo_url: e.target.value } })
                }
              />
            </div>
            <div className="md:col-span-2">
              <I18nInput
                label={t("admin.siteContent.description")}
                value={data.brand.description}
                language={language}
                onChange={(description) => setData({ ...data, brand: { ...data.brand, description } })}
                textarea
                rows={3}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "footer" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("admin.siteContent.footer")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <I18nInput
              label={t("admin.siteContent.footerDesc")}
              value={data.footer.description}
              language={language}
              onChange={(description) => setData({ ...data, footer: { ...data.footer, description } })}
              textarea
              rows={3}
            />
            <div className="space-y-2">
              <Label htmlFor="footer-email">{t("admin.siteContent.email")}</Label>
              <Input
                id="footer-email"
                type="email"
                value={data.footer.email}
                onChange={(e) => setData({ ...data, footer: { ...data.footer, email: e.target.value } })}
              />
            </div>
            <div className="md:col-span-2">
              <I18nInput
                label={t("admin.siteContent.address")}
                value={data.footer.address}
                language={language}
                onChange={(address) => setData({ ...data, footer: { ...data.footer, address } })}
                textarea
                rows={2}
              />
            </div>

            {(["github", "qq", "wechat"] as const).map((key) => (
              <div key={key} className="space-y-3 rounded-2xl border border-border/50 p-4 md:col-span-2">
                <p className="text-sm font-semibold">{t(`admin.siteContent.${key}`)}</p>
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor={`footer-${key}-label`}>{t("admin.siteContent.linkLabel")}</Label>
                    <Input
                      id={`footer-${key}-label`}
                      value={data.footer[key].label}
                      onChange={(e) =>
                        setData({
                          ...data,
                          footer: { ...data.footer, [key]: { ...data.footer[key], label: e.target.value } },
                        })
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`footer-${key}-url`}>{t("admin.siteContent.linkUrl")}</Label>
                    <Input
                      id={`footer-${key}-url`}
                      value={data.footer[key].url}
                      placeholder="https://…"
                      onChange={(e) =>
                        setData({
                          ...data,
                          footer: { ...data.footer, [key]: { ...data.footer[key], url: e.target.value } },
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            ))}

            <I18nInput
              label={t("admin.siteContent.copyright")}
              value={data.footer.copyright}
              language={language}
              onChange={(copyright) => setData({ ...data, footer: { ...data.footer, copyright } })}
            />
            <I18nInput
              label={t("admin.siteContent.note")}
              value={data.footer.note}
              language={language}
              onChange={(note) => setData({ ...data, footer: { ...data.footer, note } })}
            />
            <div className="space-y-2 md:col-span-2">
              <Label htmlFor="footer-icp">{t("admin.siteContent.icp")}</Label>
              <Input
                id="footer-icp"
                value={data.footer.icp ?? ""}
                placeholder="粤ICP备xxxxxxxx号"
                onChange={(e) => setData({ ...data, footer: { ...data.footer, icp: e.target.value } })}
              />
              <p className="text-xs text-muted-foreground">{t("admin.siteContent.icpHint")}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "about" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("admin.siteContent.about")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("admin.siteContent.aboutHint")}</p>
            <div className="space-y-2">
              <Label htmlFor="about-json">{t("admin.siteContent.aboutJson")}</Label>
              <Textarea
                id="about-json"
                value={aboutJson}
                onChange={(e) => setAboutJson(e.target.value)}
                spellCheck={false}
                className="min-h-[520px] font-mono text-xs leading-relaxed"
              />
            </div>
          </CardContent>
        </Card>
      )}

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-white/50 bg-white/70 p-3 shadow-lg backdrop-blur-2xl dark:border-white/10 dark:bg-card/80">
        <Button variant="outline" onClick={() => setResetOpen(true)} disabled={saving}>
          <RotateCcw className="h-4 w-4" />
          {t("admin.siteContent.reset")}
        </Button>
        <Button onClick={handleSave} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {t("admin.siteContent.save")}
        </Button>
      </div>

      {/* P2：站点内容重置改为输入短语确认 */}
      <DangerConfirm
        open={resetOpen}
        onOpenChange={setResetOpen}
        title={t("admin.siteContent.resetConfirm")}
        description={t("admin.siteContent.desc")}
        phrase={t("admin.list.reset")}
        confirmLabel={t("admin.siteContent.reset")}
        busy={saving}
        onConfirm={() => handleReset()}
      />
    </div>
  );
}
