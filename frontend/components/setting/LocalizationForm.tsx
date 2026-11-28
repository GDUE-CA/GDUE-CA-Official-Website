"use client";

/**
 * LocalizationForm —— 本地化系统（UI 语言 / 时区 / 区域格式 / 货币）
 *
 * 三级优先级（规范 localiation-system.md 第二节）：
 *   用户字段非空 → 用户值；用户字段 NULL → 系统全局默认（sys_default_*）
 *
 * 操作逻辑（对齐 /admin）：
 * - 语言 / 时区 / 区域 / 货币四项为成组保存：底部 SettingsSaveBar 承载「保存 / 恢复默认」，
 *   仅当存在未保存改动时可点；保存结果就地显示在保存条左侧。
 * - 「同步区域格式」「记住为默认界面语言」用 HIG 开关，改动不单独落库，随保存条提交。
 * - 不再自带页面标题，由 /setting/display 的 SettingsPage 统一承载。
 */
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import {
  SelectControl,
  SettingsRow,
  SettingsSaveBar,
  SettingsSection,
  Switch,
} from "@/components/ui/hig";
import { useDirtyGuard } from "@/components/setting/SettingGuardContext";
import { fetchProfile, updateProfile } from "@/lib/api/auth";
import { fetchPublicSettings } from "@/lib/api/system";
import { localeDisplayName, localeToRegion } from "@/lib/i18n";
import { LocaleSelector } from "@/components/locale/LocaleSelector";
import { COMMON_TIMEZONES } from "@/components/layout/TimezoneSelect";
import type { PublicSystemSettings } from "@/types/api";

const PAGE_KEY = "localization";

/** 哨兵值：表示「跟随系统」（提交时映射为空字符串 → 后端存 NULL） */
const SYS_FOLLOW = "";

/** 货币选项（ISO-4217；与后端 currency 白名单一致，含 KRW/HKD/SGD/TWD/RUB） */
const CURRENCY_OPTIONS: { value: string; zh: string; en: string }[] = [
  { value: "CNY", zh: "人民币 ¥", en: "CNY ¥" },
  { value: "USD", zh: "美元 $", en: "USD $" },
  { value: "EUR", zh: "欧元 €", en: "EUR €" },
  { value: "GBP", zh: "英镑 £", en: "GBP £" },
  { value: "JPY", zh: "日元 ¥", en: "JPY ¥" },
  { value: "KRW", zh: "韩元 ₩", en: "KRW ₩" },
  { value: "HKD", zh: "港元 HK$", en: "HKD HK$" },
  { value: "SGD", zh: "新加坡元 S$", en: "SGD S$" },
  { value: "TWD", zh: "新台币 NT$", en: "TWD NT$" },
  { value: "RUB", zh: "俄罗斯卢堡 ₽", en: "RUB ₽" },
  { value: "MOP", zh: "澳门元 MOP$", en: "MOP MOP$" },
  { value: "AUD", zh: "澳元 A$", en: "AUD A$" },
  { value: "CAD", zh: "加元 C$", en: "CAD C$" },
  { value: "CHF", zh: "瑞士法郎 Fr", en: "CHF Fr" },
];

/** 区域选项（ISO-3166-1 alpha-2 国家代码，覆盖 13 语种对应国家 + 其他主要地区） */
const REGION_OPTIONS: { value: string; zh: string; en: string }[] = [
  { value: "CN", zh: "中国大陆", en: "China" },
  { value: "SG", zh: "新加坡", en: "Singapore" },
  { value: "TW", zh: "中国台湾", en: "Taiwan" },
  { value: "HK", zh: "中国香港", en: "Hong Kong" },
  { value: "MO", zh: "中国澳门", en: "Macao" },
  { value: "JP", zh: "日本", en: "Japan" },
  { value: "KR", zh: "韩国", en: "South Korea" },
  { value: "GB", zh: "英国", en: "United Kingdom" },
  { value: "US", zh: "美国", en: "United States" },
  { value: "ES", zh: "西班牙", en: "Spain" },
  { value: "FR", zh: "法国", en: "France" },
  { value: "DE", zh: "德国", en: "Germany" },
  { value: "RU", zh: "俄罗斯", en: "Russia" },
  { value: "AU", zh: "澳大利亚", en: "Australia" },
  { value: "CA", zh: "加拿大", en: "Canada" },
  { value: "CH", zh: "瑞士", en: "Switzerland" },
];

/** 展示某 sys_default 值的可读标签 */
function sysDisplay(value: string | null | undefined, fallback = "—"): string {
  if (!value) return fallback;
  return value;
}

export function LocalizationForm() {
  const { t, locale } = useI18n();
  const { registerDirty } = useDirtyGuard();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const [sysSettings, setSysSettings] = useState<PublicSystemSettings | null>(null);

  // 4 个本地化字段（"" = 跟随系统；非空 = 用户持久值）
  const [userLocale, setUserLocale] = useState<string>("");
  const [userTimezone, setUserTimezone] = useState<string>("");
  const [userRegion, setUserRegion] = useState<string>("");
  const [userCurrency, setUserCurrency] = useState<string>("");

  // 2 个可选开关
  const [syncRegionWithLang, setSyncRegionWithLang] = useState(false);
  const [rememberAsDefault, setRememberAsDefault] = useState(false);

  // dirty 追踪
  const [initial, setInitial] = useState("");
  const dirty = useMemo(() => {
    const current = JSON.stringify({
      l: userLocale,
      tz: userTimezone,
      r: userRegion,
      c: userCurrency,
    });
    return current !== initial && initial !== "";
  }, [userLocale, userTimezone, userRegion, userCurrency, initial]);

  useEffect(() => {
    registerDirty(PAGE_KEY, dirty);
    return () => registerDirty(PAGE_KEY, false);
  }, [dirty, registerDirty]);

  // 加载用户 profile + 系统默认配置
  useEffect(() => {
    Promise.all([fetchProfile(), fetchPublicSettings()])
      .then(([p, s]) => {
        setSysSettings(s);
        setUserLocale(p.locale ?? "");
        setUserTimezone(p.timezone ?? "");
        setUserRegion(p.region_code ?? "");
        setUserCurrency(p.currency ?? "");
        setInitial(JSON.stringify({
          l: p.locale ?? "",
          tz: p.timezone ?? "",
          r: p.region_code ?? "",
          c: p.currency ?? "",
        }));
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : t("admin.profile.loadFailed"));
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 切换 locale 时，若勾选「同步更新区域格式」，联动 region_code */
  function handleLocaleChange(newLocale: string) {
    setUserLocale(newLocale);
    if (syncRegionWithLang && newLocale) {
      setUserRegion(localeToRegion(newLocale));
    }
  }

  /** 「同步区域格式」开关切换：开启时立即把当前 locale 联动到 region */
  function handleSyncRegionToggle(checked: boolean) {
    setSyncRegionWithLang(checked);
    if (checked && userLocale) {
      setUserRegion(localeToRegion(userLocale));
    }
  }

  /** 恢复为系统默认：4 字段全部置空（NULL） */
  function handleRestoreDefault() {
    setUserLocale(SYS_FOLLOW);
    setUserTimezone(SYS_FOLLOW);
    setUserRegion(SYS_FOLLOW);
    setUserCurrency(SYS_FOLLOW);
  }

  /** 读取浏览器本地时区（Intl API）写入 user.timezone */
  function handleUseBrowserTimezone() {
    try {
      const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (browserTz) setUserTimezone(browserTz);
    } catch {
      // 浏览器不支持 Intl：静默忽略
    }
  }

  async function handleSave() {
    setError(null);
    setSuccess(false);
    setSaving(true);
    try {
      await updateProfile({
        locale: userLocale,
        timezone: userTimezone,
        region_code: userRegion,
        currency: userCurrency,
      });
      setInitial(JSON.stringify({
        l: userLocale,
        tz: userTimezone,
        r: userRegion,
        c: userCurrency,
      }));
      setSuccess(true);
      setTimeout(() => setSuccess(false), 2500);
      // 勾选「记住为默认界面语言」且 locale 变化：跳转到新 locale URL
      if (rememberAsDefault && userLocale && userLocale !== locale) {
        const newPath = `/${userLocale}/setting/display`;
        window.location.assign(newPath);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("admin.profile.saveError"));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="px-4 text-[13px] text-muted-foreground">{t("common.loading")}</p>;
  }

  const isZh = locale.startsWith("zh");

  // 系统默认值展示（用于「跟随系统：xxx」标签）
  const sysLocaleDisplay = sysSettings?.sys_default_locale
    ? localeDisplayName(sysSettings.sys_default_locale)
    : t("setting.localization.notSet");
  const sysTzDisplay = sysDisplay(sysSettings?.sys_default_timezone, t("setting.localization.notSet"));
  const sysRegionDisplay = (() => {
    const code = sysSettings?.sys_default_region;
    if (!code) return t("setting.localization.notSet");
    const found = REGION_OPTIONS.find((o) => o.value === code);
    return found ? (isZh ? found.zh : found.en) : code;
  })();
  const sysCurrencyDisplay = (() => {
    const code = sysSettings?.sys_default_currency;
    if (!code) return t("setting.localization.notSet");
    const found = CURRENCY_OPTIONS.find((o) => o.value === code);
    return found ? (isZh ? found.zh : found.en) : code;
  })();

  return (
    <>
      <SettingsSection
        title={t("setting.localization.localeTitle")}
        footer={`${t("setting.localization.localeDesc")} ${t("setting.localization.disclaimer")}`}
      >
        <div className="px-4 py-3.5">
          <div className="text-[15px] font-medium leading-snug text-foreground">
            {t("setting.localization.uiLanguage")}
          </div>
          <div className="mt-2.5">
            <LocaleSelector
              value={userLocale}
              onChange={handleLocaleChange}
              includeSystemOption
              systemOptionLabel={t("setting.localization.followSystem", {
                value: sysLocaleDisplay,
              })}
            />
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
            {t("setting.localization.localeHint")}
          </p>
        </div>
      </SettingsSection>

      <SettingsSection
        title={t("setting.localization.timezoneTitle")}
        footer={t("setting.localization.timezoneDesc")}
      >
        <SettingsRow
          label={t("setting.localization.timezoneRowLabel")}
          control={
            <SelectControl
              value={userTimezone}
              onChange={setUserTimezone}
              ariaLabel={t("setting.localization.timezone")}
              options={[
                {
                  value: SYS_FOLLOW,
                  label: t("setting.localization.followSystem", { value: sysTzDisplay }),
                },
                ...COMMON_TIMEZONES.map((tzName) => ({ value: tzName, label: tzName })),
              ]}
            />
          }
        />
        <SettingsRow
          label={t("setting.localization.useBrowserTimezone")}
          onClick={handleUseBrowserTimezone}
          chevron
        />
      </SettingsSection>

      <SettingsSection
        title={t("setting.localization.regionTitle")}
        footer={t("setting.localization.regionDesc")}
      >
        <SettingsRow
          label={t("setting.localization.regionRowLabel")}
          description={t("setting.localization.regionHint")}
          control={
            <SelectControl
              value={userRegion}
              onChange={setUserRegion}
              ariaLabel={t("setting.localization.regionCode")}
              options={[
                {
                  value: SYS_FOLLOW,
                  label: t("setting.localization.followSystem", { value: sysRegionDisplay }),
                },
                ...REGION_OPTIONS.map((o) => ({ value: o.value, label: isZh ? o.zh : o.en })),
              ]}
            />
          }
        />
      </SettingsSection>

      <SettingsSection
        title={t("setting.localization.currencyTitle")}
        footer={t("setting.localization.currencyDesc")}
      >
        <SettingsRow
          label={t("setting.localization.currency")}
          control={
            <SelectControl
              value={userCurrency}
              onChange={setUserCurrency}
              ariaLabel={t("setting.localization.currency")}
              options={[
                {
                  value: SYS_FOLLOW,
                  label: t("setting.localization.followSystem", { value: sysCurrencyDisplay }),
                },
                ...CURRENCY_OPTIONS.map((o) => ({ value: o.value, label: isZh ? o.zh : o.en })),
              ]}
            />
          }
        />
      </SettingsSection>

      <SettingsSection>
        <SettingsRow
          label={t("setting.localization.syncRegionWithLang")}
          control={
            <Switch
              checked={syncRegionWithLang}
              onChange={handleSyncRegionToggle}
              label={t("setting.localization.syncRegionWithLang")}
            />
          }
        />
        <SettingsRow
          label={t("setting.localization.rememberAsDefault")}
          control={
            <Switch
              checked={rememberAsDefault}
              onChange={setRememberAsDefault}
              label={t("setting.localization.rememberAsDefault")}
            />
          }
        />
        <SettingsSaveBar
          saving={saving}
          saved={success && !error}
          error={error}
          disabled={!dirty}
          savedLabel={t("setting.saved")}
          onSave={() => void handleSave()}
          saveLabel={t("setting.save")}
          extra={
            <Button type="button" variant="outline" size="sm" onClick={handleRestoreDefault}>
              {t("setting.localization.restoreDefault")}
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}
