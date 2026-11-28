"use client";

/**
 * DisplayStyleForm —— 界面与显示：色彩模式 / 风格主题 / 字体大小 / 减弱动画 / 横屏
 *
 * 操作逻辑（对齐 /admin）：
 * - 全部为即时生效项，不设保存按钮；改动先本地应用 + 写缓存，再异步持久化到
 *   /api/account/display（账号多端同步），失败不回滚本地体验（网络恢复后下次进入会校正）。
 * - 仅负责内容分组，不再自带页面标题；外层由 /setting/display 的 SettingsPage 统一承载。
 */
import { useEffect, useState } from "react";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import RotateCcw from "@/assets/icons/action/rotate-ccw.svg";
import { useI18n } from "@/i18n/provider";
import {
  SegmentedControl,
  SelectControl,
  SettingsRow,
  SettingsSection,
  Switch,
} from "@/components/ui/hig";
import { getStoredTheme, onSystemThemeChange } from "@/lib/theme";
import { useTheme } from "@/components/theme/ThemeProvider";
import { fetchDisplayPreference, updateDisplayPreference } from "@/lib/api/account";
import type { ColorScheme } from "@/types/api";
import {
  FONT_SCALE_DEFAULT,
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  FONT_SCALE_STEP,
  applyColorScheme,
  applyFontScale,
  applyLandscape,
  applyReduceMotion,
  clampFontScale,
  readDisplayCache,
  writeDisplayCache,
  type DisplayPrefsCache,
} from "@/lib/displayPrefs";
import { cn } from "@/lib/utils";

/** 风格主题图标按布局骨架推断，此处只用于选择器文案无需图标 */

export function DisplayStyleForm() {
  const { t } = useI18n();
  const { themes, current: style, setTheme: setStyleTheme } = useTheme();

  const [mounted, setMounted] = useState(false);
  const [scheme, setScheme] = useState<ColorScheme>("system");
  const [fontScale, setFontScaleState] = useState(FONT_SCALE_DEFAULT);
  const [landscape, setLandscape] = useState(true);
  const [reduceMotion, setReduceMotion] = useState(() => readDisplayCache().reduce_motion);
  const [prefs, setPrefs] = useState<DisplayPrefsCache>(readDisplayCache());

  // 进入时先按本地缓存即时应用，再拉账号偏好校正（多端同步）
  useEffect(() => {
    setScheme(getStoredTheme());
    setMounted(true);
    const cache = readDisplayCache();
    setFontScaleState(cache.font_scale);
    setLandscape(cache.enable_landscape);
    applyFontScale(cache.font_scale);
    void applyLandscape(cache.enable_landscape);
    setReduceMotion(cache.reduce_motion);
    applyReduceMotion(cache.reduce_motion);

    fetchDisplayPreference()
      .then((p) => {
        const next: DisplayPrefsCache = {
          theme_name: p.theme_name,
          color_scheme: p.color_scheme,
          font_scale: clampFontScale(p.font_scale),
          enable_landscape: p.enable_landscape,
          reduce_motion: p.reduce_motion === true,
        };
        setPrefs(next);
        writeDisplayCache(next);
        setScheme(p.color_scheme);
        applyColorScheme(p.color_scheme);
        setFontScaleState(next.font_scale);
        applyFontScale(next.font_scale);
        setLandscape(p.enable_landscape);
        void applyLandscape(p.enable_landscape);
        setReduceMotion(next.reduce_motion);
        applyReduceMotion(next.reduce_motion);
        if (p.theme_name) setStyleTheme(p.theme_name);
      })
      .catch(() => {
        /* 未登录/网络失败时沿用本地缓存 */
      });

    return onSystemThemeChange(() => {
      if (readDisplayCache().color_scheme === "system") applyColorScheme("system");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 本地立即应用 + 缓存 + 异步持久化到账号 */
  function persist(patch: Partial<DisplayPrefsCache>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    writeDisplayCache(next);
    void updateDisplayPreference(patch).catch(() => {
      /* 持久化失败不影响本地体验 */
    });
  }

  function handleScheme(mode: ColorScheme) {
    setScheme(mode);
    applyColorScheme(mode);
    persist({ color_scheme: mode });
  }

  function handleStyle(key: string) {
    setStyleTheme(key);
    persist({ theme_name: key });
  }

  function handleFontScale(value: number) {
    const v = clampFontScale(value);
    setFontScaleState(v);
    applyFontScale(v);
    persist({ font_scale: v });
  }

  function handleLandscape(enabled: boolean) {
    setLandscape(enabled);
    void applyLandscape(enabled);
    persist({ enable_landscape: enabled });
  }

  function handleReduceMotion(enabled: boolean) {
    setReduceMotion(enabled);
    applyReduceMotion(enabled);
    persist({ reduce_motion: enabled });
  }

  return (
    <>
      <SettingsSection
        title={t("setting.display.appearanceTitle")}
        footer={t("setting.display.colorSchemeHint")}
      >
        <div className="px-4 py-3.5">
          <SegmentedControl
            ariaLabel={t("setting.display.colorSchemeTitle")}
            value={mounted ? scheme : "system"}
            onChange={(v) => handleScheme(v as ColorScheme)}
            options={[
              { value: "light", label: t("common.themeLight") },
              { value: "dark", label: t("common.themeDark") },
              { value: "system", label: t("setting.appearance.themeSystem") },
            ]}
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title={t("setting.appearance.styleTitle")}
        footer={t("setting.appearance.styleHint")}
      >
        <SettingsRow
          label={t("setting.appearance.currentStyle")}
          control={
            themes.length === 0 ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : (
              <SelectControl
                value={mounted ? style : ""}
                onChange={handleStyle}
                ariaLabel={t("setting.appearance.styleTitle")}
                options={themes.map((th) => ({ value: th.key, label: th.name }))}
              />
            )
          }
        />
      </SettingsSection>

      <SettingsSection
        title={t("setting.display.fontScaleTitle")}
        footer={t("setting.display.fontScaleHint")}
      >
        <div className="px-4 py-3.5">
          <div className="flex items-center gap-3">
            <span className="text-[13px] text-muted-foreground">A</span>
            <input
              type="range"
              min={FONT_SCALE_MIN}
              max={FONT_SCALE_MAX}
              step={FONT_SCALE_STEP}
              value={fontScale}
              onChange={(e) => handleFontScale(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-sky-500"
              aria-label={t("setting.display.fontScaleTitle")}
            />
            <span className="text-[17px] text-muted-foreground">A</span>
            <span className="w-12 text-right text-[13px] font-medium tabular-nums text-muted-foreground">
              {Math.round(fontScale * 100)}%
            </span>
            <button
              type="button"
              disabled={fontScale === FONT_SCALE_DEFAULT}
              onClick={() => handleFontScale(FONT_SCALE_DEFAULT)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[13px] text-sky-600 transition-colors",
                "hover:text-sky-700 disabled:cursor-not-allowed disabled:opacity-40 dark:text-sky-400"
              )}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t("setting.display.resetFont")}
            </button>
          </div>
          <p
            className="mt-3 rounded-[10px] bg-black/[0.03] px-3 py-2 text-muted-foreground dark:bg-white/[0.04]"
            style={{ fontSize: "0.95em" }}
          >
            {t("setting.display.fontPreview")}
          </p>
        </div>
      </SettingsSection>

      <SettingsSection title={t("setting.display.reduceMotionTitle")} footer={t("setting.display.reduceMotionHint")}>
        <SettingsRow
          label={t("setting.display.motionRowLabel")}
          description={
            reduceMotion
              ? t("setting.display.reduceMotionStateOn")
              : t("setting.display.reduceMotionStateOff")
          }
          control={
            <Switch
              checked={reduceMotion}
              onChange={handleReduceMotion}
              label={t("setting.display.motionRowLabel")}
            />
          }
        />
      </SettingsSection>

      {/* 横屏模式仅移动端可调（桌面/iPad 横竖屏由系统决定） */}
      <SettingsSection
        title={t("setting.display.landscapeTitle")}
        footer={t("setting.display.landscapeHint")}
        className="md:hidden"
      >
        <SettingsRow
          label={t("setting.display.landscapeTitle")}
          control={
            <Switch
              checked={landscape}
              onChange={handleLandscape}
              label={t("setting.display.landscapeTitle")}
            />
          }
        />
      </SettingsSection>
    </>
  );
}
