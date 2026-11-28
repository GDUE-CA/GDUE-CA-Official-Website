"use client";

/**
 * PrivacyForm —— 隐私设置（与 /admin 设置页同款 HIG 操作逻辑）
 *
 * 三组控制（存储于 User.profile_privacy JSON）：
 * A. 资料可见性：个性签名 / 性别 / 生日 / 真实姓名 / 学校信息（公开 ↔ 仅自己）
 * B. 发现与搜索权限：discoverability = all | members | none
 * C. 内容默认可见范围：default_scope = public | members | private
 *
 * 操作逻辑（对齐 /admin）：
 * - 开关 / 选择器改动即保存（无需底部保存按钮）：先乐观更新，成功写回服务端结果，
 *   失败回滚并保留行内错误；保存中禁用控件防并发。
 * - 保存成功仅在页头短暂显示「已保存」，不弹 Toast、不跳转。
 * - 页面无未保存态，因此不再注册 dirty 守卫。
 */
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/i18n/provider";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import {
  Notice,
  SelectControl,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsValueRow,
  Switch,
} from "@/components/ui/hig";
import { SavedIndicator, useSavedFlash } from "@/components/setting/SavedIndicator";
import { fetchProfile, updateProfile } from "@/lib/api/auth";

type Discoverability = "all" | "members" | "none";
type DefaultScope = "public" | "members" | "private";

/** 单项可见性：true=公开，false=仅自己 */
type VisibilityMap = {
  bio: boolean;
  gender: boolean;
  birthday: boolean;
  /** 真实姓名对外展示开关（默认关闭，语义与其他字段相反：缺失=不展示） */
  real_name: boolean;
  /** 学校信息（学院/班级/学号）对外展示开关（默认关闭，语义同 real_name） */
  school_info: boolean;
};

interface PrivacyState extends VisibilityMap {
  discoverability: Discoverability;
  default_scope: DefaultScope;
}

const DEFAULT_STATE: PrivacyState = {
  bio: true,
  gender: true,
  birthday: true,
  real_name: false,
  school_info: false,
  discoverability: "all",
  default_scope: "public",
};

/** 从 profile_privacy JSON 解析；缺失项走默认值（real_name 默认关闭，需显式 public 才开启） */
function parsePrivacy(p: Record<string, string> | null | undefined): PrivacyState {
  const get = (k: keyof VisibilityMap) => p?.[k] !== "private";
  const disc = p?.discoverability;
  const scope = p?.default_scope;
  return {
    bio: get("bio"),
    gender: get("gender"),
    birthday: get("birthday"),
    real_name: p?.real_name === "public",
    school_info: p?.school_info === "public",
    discoverability: disc === "members" || disc === "none" ? disc : "all",
    default_scope: scope === "members" || scope === "private" ? scope : "public",
  };
}

/** 内部状态 → 后端 profile_privacy 字符串映射表 */
function toPayload(s: PrivacyState): Record<string, string> {
  return {
    bio: s.bio ? "public" : "private",
    gender: s.gender ? "public" : "private",
    birthday: s.birthday ? "public" : "private",
    real_name: s.real_name ? "public" : "private",
    school_info: s.school_info ? "public" : "private",
    discoverability: s.discoverability,
    default_scope: s.default_scope,
  };
}

export function PrivacyForm() {
  const { t } = useI18n();
  const { saved, flash } = useSavedFlash();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<PrivacyState>(DEFAULT_STATE);

  useEffect(() => {
    (async () => {
      try {
        const p = await fetchProfile();
        setState(parsePrivacy(p.profile_privacy));
      } catch (err) {
        setError(err instanceof Error ? err.message : t("admin.profile.loadFailed"));
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 立即保存：乐观更新 → 失败回滚（与 /admin 开关一致的操作语义） */
  const commit = useCallback(
    async (next: PrivacyState) => {
      const prev = state;
      setState(next);
      setSaving(true);
      setError(null);
      try {
        const updated = await updateProfile({ profile_privacy: toPayload(next) });
        setState(parsePrivacy(updated.profile_privacy));
        flash();
      } catch (err) {
        setState(prev);
        setError(err instanceof Error ? err.message : t("setting.privacy.saveFailed"));
      } finally {
        setSaving(false);
      }
    },
    [state, flash, t]
  );

  function patch<K extends keyof PrivacyState>(key: K, value: PrivacyState[K]) {
    void commit({ ...state, [key]: value });
  }

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const visibilityRows: { key: keyof VisibilityMap; label: string; desc?: string }[] = [
    { key: "bio", label: t("setting.privacy.bio") },
    { key: "gender", label: t("setting.privacy.gender") },
    { key: "birthday", label: t("setting.privacy.birthday") },
    { key: "real_name", label: t("setting.privacy.realName"), desc: t("setting.privacy.realNameHint") },
    { key: "school_info", label: t("setting.privacy.schoolInfo"), desc: t("setting.privacy.schoolInfoHint") },
  ];

  return (
    <SettingsPage
      title={t("setting.privacy.title")}
      description={t("setting.privacy.hint")}
      actions={<SavedIndicator show={saved} />}
    >
      {error && <Notice tone="warning">{error}</Notice>}

      <SettingsSection title={t("setting.privacy.visibilityTitle")}>
        {/* 地区：硬性约束永久公开（只读行，与可切换行同样的 HIG 行形态） */}
        <SettingsValueRow
          label={t("setting.privacy.regionPermanent")}
          value={t("setting.privacy.public")}
          description={t("setting.privacy.regionPermanentHint")}
        />
        {visibilityRows.map(({ key, label, desc }) => (
          <SettingsRow
            key={key}
            label={label}
            description={desc}
            control={
              <div className="flex shrink-0 items-center gap-2.5">
                <span className="text-[13px] text-muted-foreground">
                  {state[key] ? t("setting.privacy.public") : t("setting.privacy.private")}
                </span>
                <Switch
                  checked={state[key]}
                  disabled={saving}
                  onChange={(next) => patch(key, next)}
                  label={label}
                />
              </div>
            }
          />
        ))}
      </SettingsSection>

      <SettingsSection
        title={t("setting.privacy.discoverTitle")}
        footer={t("setting.privacy.discoverHint")}
      >
        <SettingsRow
          label={t("setting.privacy.discoverRowLabel")}
          control={
            <SelectControl
              value={state.discoverability}
              disabled={saving}
              onChange={(v) => patch("discoverability", v as Discoverability)}
              ariaLabel={t("setting.privacy.discoverTitle")}
              options={[
                { value: "all", label: t("setting.privacy.discoverAll") },
                { value: "members", label: t("setting.privacy.discoverMembers") },
                { value: "none", label: t("setting.privacy.discoverNone") },
              ]}
            />
          }
        />
      </SettingsSection>

      <SettingsSection
        title={t("setting.privacy.scopeTitle")}
        footer={t("setting.privacy.scopeHint")}
      >
        <SettingsRow
          label={t("setting.privacy.scopeRowLabel")}
          control={
            <SelectControl
              value={state.default_scope}
              disabled={saving}
              onChange={(v) => patch("default_scope", v as DefaultScope)}
              ariaLabel={t("setting.privacy.scopeTitle")}
              options={[
                { value: "public", label: t("setting.privacy.scopePublic") },
                { value: "members", label: t("setting.privacy.scopeMembers") },
                { value: "private", label: t("setting.privacy.scopePrivate") },
              ]}
            />
          }
        />
      </SettingsSection>
    </SettingsPage>
  );
}
