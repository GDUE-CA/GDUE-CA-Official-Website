"use client";

/**
 * RegionForm —— Tab-2 地区与时区
 *
 * - 自动探测：开启时调 GET /api/geo/detect 仅回填国家（子行政区由用户手动确认）
 * - 国家：SearchableSelect（/api/geo/countries，接口顺序即 CN/HK/MO/TW 置顶）
 * - 选中国家后 fetch /api/geo/subdivisions：
 *   - has_second_level=true → 一级 + 二级两个 SearchableSelect（切一级时二级重置）
 *   - has_second_level=false → 仅一级
 *   - items=[] → 两个下拉隐藏，渲染自由文本 locality_text
 * - 校验：有行政区数据时一级必填、has_second_level 时二级必填
 * - 时区卡片：复用 TimezoneSelect，与地区同一表单一起保存（timezone "" = 自动探测）
 * - 地区与时区互不影响
 */
import { useEffect, useMemo, useState } from "react";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import { useI18n } from "@/i18n/provider";
import {
  SettingsRow,
  SettingsSaveBar,
  SettingsSection,
  Switch,
} from "@/components/ui/hig";
import { SearchableSelect, type SearchableSelectOption } from "@/components/setting/SearchableSelect";
import { useDirtyGuard } from "@/components/setting/SettingGuardContext";
import { fetchProfile, updateProfile } from "@/lib/api/auth";
import { fetchGeoCountries, fetchGeoSubdivisions, detectCountry } from "@/lib/api/geo";
import type { GeoCountry, SubdivisionsResponse } from "@/types/api";

const PAGE_KEY = "region";

export function RegionForm() {
  const { t, locale } = useI18n();
  const { registerDirty } = useDirtyGuard();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const [countries, setCountries] = useState<GeoCountry[]>([]);
  const [countryCode, setCountryCode] = useState("");
  const [sub, setSub] = useState<SubdivisionsResponse | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subdiv1, setSubdiv1] = useState("");
  const [subdiv2, setSubdiv2] = useState("");
  const [localityText, setLocalityText] = useState("");

  // 自动探测
  const [autoDetect, setAutoDetect] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detectMsg, setDetectMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [initial, setInitial] = useState<string | null>(null);

  const isZh = locale.startsWith("zh");

  useEffect(() => {
    (async () => {
      try {
        const [p, cs] = await Promise.all([fetchProfile(), fetchGeoCountries()]);
        setCountries(cs);
        const snap = {
          cc: "",
          s1: "",
          s2: "",
          lt: "",
        };
        if (p.country_code) {
          snap.cc = p.country_code;
          setCountryCode(p.country_code);
          try {
            const s = await fetchGeoSubdivisions(p.country_code);
            setSub(s);
            if (s.items.length > 0) {
              const item = s.items.find((i) => i.code === p.subdiv1_code);
              if (p.subdiv1_code && item) {
                snap.s1 = p.subdiv1_code;
                setSubdiv1(p.subdiv1_code);
                if (p.subdiv2_code && item.children.some((c) => c.code === p.subdiv2_code)) {
                  snap.s2 = p.subdiv2_code;
                  setSubdiv2(p.subdiv2_code);
                }
              }
            } else {
              snap.lt = p.locality_text ?? "";
              setLocalityText(p.locality_text ?? "");
            }
          } catch {
            // 行政区数据加载失败：按未收录处理，回退自由文本
            snap.lt = p.locality_text ?? "";
            setLocalityText(p.locality_text ?? "");
          }
        } else if (p.locality_text) {
          snap.lt = p.locality_text;
          setLocalityText(p.locality_text);
        }
        setInitial(JSON.stringify(snap));
      } catch (err) {
        setError(err instanceof Error ? err.message : t("admin.profile.loadFailed"));
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dirty =
    initial !== null &&
    JSON.stringify({ cc: countryCode, s1: subdiv1, s2: subdiv2, lt: localityText }) !== initial;

  useEffect(() => {
    registerDirty(PAGE_KEY, dirty);
    return () => registerDirty(PAGE_KEY, false);
  }, [dirty, registerDirty]);

  const countryOptions = useMemo<SearchableSelectOption[]>(
    () =>
      countries.map((c) => ({
        value: c.iso2,
        label: isZh ? c.display_name_zh : c.name_en,
        keywords: `${c.iso2} ${c.display_name_zh} ${c.name_en} ${c.official_name}`,
      })),
    [countries, isZh]
  );

  const subdiv1Options = useMemo<SearchableSelectOption[]>(
    () =>
      (sub?.items ?? []).map((i) => ({
        value: i.code,
        label: isZh ? i.name_zh : i.name_en,
        keywords: `${i.code} ${i.name_zh} ${i.name_en}`,
      })),
    [sub, isZh]
  );

  const subdiv2Options = useMemo<SearchableSelectOption[]>(() => {
    const item = sub?.items.find((i) => i.code === subdiv1);
    return (item?.children ?? []).map((c) => ({
      value: c.code,
      label: isZh ? c.name_zh : c.name_en,
      keywords: `${c.code} ${c.name_zh} ${c.name_en}`,
    }));
  }, [sub, subdiv1, isZh]);

  const hasSubdivItems = (sub?.items.length ?? 0) > 0;
  const showSecondLevel = hasSubdivItems && !!sub?.has_second_level;

  /** 拉取某国家的行政区划；失败按未收录（自由文本）处理 */
  async function loadSubdivisions(iso2: string) {
    setSubLoading(true);
    try {
      const s = await fetchGeoSubdivisions(iso2);
      setSub(s);
    } catch {
      setSub({ has_second_level: false, items: [] });
    } finally {
      setSubLoading(false);
    }
  }

  function handleCountryChange(v: string) {
    setCountryCode(v);
    setSubdiv1("");
    setSubdiv2("");
    setLocalityText("");
    setSub(null);
    setError(null);
    setDetectMsg(null);
    if (v) void loadSubdivisions(v);
  }

  function handleSubdiv1Change(v: string) {
    setSubdiv1(v);
    // 切换一级时重置二级
    setSubdiv2("");
  }

  /** 自动探测地区：仅回填国家，子行政区提示用户手动确认 */
  async function handleAutoDetect(on: boolean) {
    setAutoDetect(on);
    setDetectMsg(null);
    if (!on) return;
    setDetecting(true);
    try {
      const { iso2 } = await detectCountry();
      if (iso2) {
        if (iso2 !== countryCode) {
          setCountryCode(iso2);
          setSubdiv1("");
          setSubdiv2("");
          setLocalityText("");
          setSub(null);
          await loadSubdivisions(iso2);
        }
        setDetectMsg({ type: "ok", text: t("setting.region.detectSuccess") });
      } else {
        setDetectMsg({ type: "err", text: t("setting.region.detectFailed") });
      }
    } catch {
      setDetectMsg({ type: "err", text: t("setting.region.detectFailed") });
    } finally {
      setDetecting(false);
    }
  }

  async function handleSave() {
    setError(null);
    setSuccess(false);
    // 校验：有标准行政区数据时，一级必填；存在二级时二级必填
    if (hasSubdivItems) {
      if (!subdiv1) {
        setError(t("setting.region.requireSubdiv1"));
        return;
      }
      if (showSecondLevel && !subdiv2) {
        setError(t("setting.region.requireSubdiv2"));
        return;
      }
    }
    setSaving(true);
    try {
      await updateProfile({
        country_code: countryCode,
        subdiv1_code: subdiv1,
        subdiv2_code: subdiv2,
        locality_text: localityText.trim(),
      });
      setInitial(JSON.stringify({
        cc: countryCode,
        s1: subdiv1,
        s2: subdiv2,
        lt: localityText.trim(),
      }));
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("admin.profile.saveError"));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="px-4 text-[13px] text-muted-foreground">{t("common.loading")}</p>;
  }

  return (
    <>
      <SettingsSection title={t("setting.region.locationTitle")} footer={t("profile.locationHint")}>
        <SettingsRow
          label={t("setting.region.autoDetect")}
          description={
            detectMsg ? (
              <span className={detectMsg.type === "ok" ? "text-emerald-600" : "text-destructive"}>
                {detectMsg.text}
              </span>
            ) : undefined
          }
          control={
            detecting ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : (
              <Switch
                checked={autoDetect}
                onChange={(v) => void handleAutoDetect(v)}
                label={t("setting.region.autoDetect")}
              />
            )
          }
        />

        <AreaField label={t("setting.region.country")}>
          <SearchableSelect
            value={countryCode}
            onChange={handleCountryChange}
            options={countryOptions}
            placeholder={t("profile.selectCountry")}
            ariaLabel={t("setting.region.country")}
          />
        </AreaField>

        {subLoading && (
          <div className="px-4 py-3.5 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        )}

        {/* 行政区：有标准数据 → 下拉；无 → 自由文本 */}
        {countryCode && !subLoading && hasSubdivItems && (
          <>
            <AreaField label={t("setting.region.subdiv1")}>
              <SearchableSelect
                value={subdiv1}
                onChange={handleSubdiv1Change}
                options={subdiv1Options}
                placeholder={t("profile.selectRegion")}
                ariaLabel={t("setting.region.subdiv1")}
              />
            </AreaField>
            {showSecondLevel && (
              <AreaField label={t("setting.region.subdiv2")}>
                <SearchableSelect
                  value={subdiv2}
                  onChange={setSubdiv2}
                  options={subdiv2Options}
                  placeholder={t("profile.selectLocality")}
                  ariaLabel={t("setting.region.subdiv2")}
                />
              </AreaField>
            )}
          </>
        )}
        {countryCode && !subLoading && !hasSubdivItems && (
          <AreaField label={t("setting.region.subdiv1")} hint={t("setting.region.freeTextHint")}>
            <input
              id="rf-localityText"
              value={localityText}
              onChange={(e) => setLocalityText(e.target.value)}
              placeholder={t("setting.region.localityPlaceholder")}
              className="h-9 w-full rounded-lg bg-black/[0.045] px-3 text-[15px] text-foreground outline-none ring-1 ring-transparent transition placeholder:text-muted-foreground/60 focus:bg-white focus:ring-sky-400/60 dark:bg-white/[0.06] dark:focus:bg-white/10"
            />
          </AreaField>
        )}
        <SettingsSaveBar
          saving={saving}
          saved={success && !error}
          error={error}
          disabled={!dirty || subLoading}
          savedLabel={t("setting.saved")}
          onSave={() => void handleSave()}
          saveLabel={t("setting.saveChanges")}
        />
      </SettingsSection>
    </>
  );
}

/** 地区类专业字段行：标签在上、控件整行（SearchableSelect 需要完整宽度） */
function AreaField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-4 py-3.5 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45">
      <div className="text-[15px] font-medium leading-snug text-foreground">{label}</div>
      <div className="mt-2">{children}</div>
      {hint ? <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
