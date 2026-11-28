"use client";

/**
 * ProfileForm —— Tab-1 基础资料（HIG 版，操作逻辑对齐 /admin）
 *
 * - 字段：显示昵称 / 真实姓名 / 学号 / 手机号（区号选择 + 号码）/ 邮箱（只读）/ 性别 / 生日 / 签名
 * - 手机号：区号来自 /api/geo/countries（dial_code 去重升序）；
 *   保存时合并为 "+86 138xxxx"，编辑时按 +区号 号码 拆回
 * - 成组保存：底部 SettingsSaveBar 仅在脏态可点，一次性 PUT /api/auth/profile；
 *   保存结果（成功 / 字段级错误）就地显示，不弹窗、不跳转
 * - 头像 / 封面独立接口即时生效，不计入 dirty
 * - 永不展示 / 修改 role 字段
 */
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { SearchableSelect, type SearchableSelectOption } from "@/components/setting/SearchableSelect";
import { AvatarUploader } from "@/components/setting/AvatarUploader";
import { BannerUploader } from "@/components/setting/BannerUploader";
import {
  EMPTY_SCHOOL_CASCADE,
  SchoolCascadeSelects,
  type SchoolCascadeValue,
} from "@/components/setting/SchoolCascadeSelects";
import { SchoolVerifyCard } from "@/components/setting/SchoolVerifyCard";
import { BadgeList } from "@/components/user/BadgeChip";
import { useDirtyGuard } from "@/components/setting/SettingGuardContext";
import { fetchProfile, updateProfile } from "@/lib/api/auth";
import { fetchPublicProfile } from "@/lib/api/profile";
import { fetchGeoCountries } from "@/lib/api/geo";
import type { AdminUser, BadgeOut, GeoCountry } from "@/types/api";
import {
  SelectControl,
  SettingsPage,
  SettingsRow,
  SettingsSaveBar,
  SettingsSection,
  SettingsValueRow,
  TextFieldRow,
} from "@/components/ui/hig";
import { QRCodeSVG } from "qrcode.react";
import { utcToLocalInput, localInputToUtcIso } from "@/lib/utils";
import { isStudentIdFormat, normalizeStudentId } from "@/lib/studentId";
import { useServerFieldErrors } from "@/lib/hooks/useServerFieldErrors";

/** 从 "+86 138xxxx" 拆出区号与号码 */
function parsePhone(phone: string): { dial: string; number: string } {
  const m = phone.trim().match(/^\+(\d+)\s*(.+)$/);
  if (m) return { dial: m[1], number: m[2].trim() };
  return { dial: "", number: phone.trim() };
}

const PAGE_KEY = "profile";

/** 后端请求体字段名（data-field 对位，与 1001 data.errors[].field 一致） */
type ProfileField =
  | "display_name" | "real_name" | "student_id" | "phone"
  | "gender" | "birthday" | "bio";

export function ProfileForm() {
  const { t, locale } = useI18n();
  const { registerDirty } = useDirtyGuard();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldErrors = useServerFieldErrors<ProfileField>({ fallback: t("admin.profile.saveError") });
  const fe = fieldErrors.errors;
  const [success, setSuccess] = useState(false);

  const [profile, setProfile] = useState<AdminUser | null>(null);
  const [countries, setCountries] = useState<GeoCountry[]>([]);
  /** 本人徽章预览（仅展示不可编辑；取自公开主页接口，含系统徽章+自定义徽章） */
  const [badges, setBadges] = useState<BadgeOut[]>([]);

  const [displayName, setDisplayName] = useState("");
  const [realName, setRealName] = useState("");
  const [studentId, setStudentId] = useState("");
  const [dial, setDial] = useState("");
  const [phoneBody, setPhoneBody] = useState("");
  // 规格 §4.1：性别（male/female/hidden）/ 生日 / 个性签名
  const [gender, setGender] = useState("");
  const [birthday, setBirthday] = useState("");
  const [bio, setBio] = useState("");
  // Module D：学校资料（学院/年级/专业/班级外键 ID 联动；仅已验证用户显示）
  const [schoolCascade, setSchoolCascade] = useState<SchoolCascadeValue>({ ...EMPTY_SCHOOL_CASCADE });

  // 初始快照，用于 dirty 判断（用 state，render 中读取不触发 ref 规则）
  const [initial, setInitial] = useState<string | null>(null);
  // 学校资料初始快照（四个外键 ID；独立对比，只有变化才成组提交）
  const [initialCascade, setInitialCascade] = useState("");

  const isZh = locale.startsWith("zh");

  useEffect(() => {
    (async () => {
      try {
        const [p, cs] = await Promise.all([fetchProfile(), fetchGeoCountries()]);
        setCountries(cs);
        setProfile(p);
        setDisplayName(p.display_name ?? "");
        setRealName(p.real_name ?? "");
        setStudentId(p.student_id ?? "");
        // Module D：学校资料（仅已通过学校身份验证的用户可编辑）
        const verified = p.identity_school_verified === true;
        const cascade: SchoolCascadeValue = verified
          ? {
              college_id: p.college_id ?? null,
              major_id: p.major_id ?? null,
              grade_id: p.grade_id ?? null,
              class_id: p.class_id ?? null,
            }
          : { ...EMPTY_SCHOOL_CASCADE };
        setSchoolCascade(cascade);
        setInitialCascade(JSON.stringify(cascade));
        // 徽章预览：走公开主页接口（本人视角，含系统徽章动态计算结果）
        fetchPublicProfile(p.username)
          .then((pub) => setBadges(pub.badges ?? []))
          .catch(() => setBadges([]));
        const { dial: d, number: n } = parsePhone(p.phone ?? "");
        setPhoneBody(n);
        setDial(d || (cs.some((c) => c.dial_code === "86") ? "86" : (cs[0]?.dial_code ?? "")));
        setGender(p.gender ?? "");
        setBirthday(p.birthday ? utcToLocalInput(p.birthday) : "");
        setBio(p.bio ?? "");
        setInitial(JSON.stringify({
          dn: p.display_name ?? "",
          rn: p.real_name ?? "",
          si: p.student_id ?? "",
          dial: d || (cs.some((c) => c.dial_code === "86") ? "86" : (cs[0]?.dial_code ?? "")),
          pb: n,
          g: p.gender ?? "",
          bd: p.birthday ? utcToLocalInput(p.birthday) : "",
          bio: p.bio ?? "",
        }));
      } catch (err) {
        setError(err instanceof Error ? err.message : t("admin.profile.loadFailed"));
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 区号选项：dial_code 去重 + 按数值升序，标签 "+86 中文名/英文名"
  const dialOptions = useMemo<SearchableSelectOption[]>(() => {
    const seen = new Map<string, string>();
    for (const c of countries) {
      if (!c.dial_code || seen.has(c.dial_code)) continue;
      seen.set(c.dial_code, isZh ? c.display_name_zh : c.name_en);
    }
    return [...seen.entries()]
      .sort((a, b) => Number.parseInt(a[0], 10) - Number.parseInt(b[0], 10))
      .map(([code, name]) => ({
        value: code,
        label: `+${code} ${name}`,
        keywords: `+${code} ${name} ${code}`,
      }));
  }, [countries, isZh]);

  const dirty =
    initial !== null &&
    (JSON.stringify({ dn: displayName, rn: realName, si: studentId, dial, pb: phoneBody, g: gender, bd: birthday, bio }) !==
      initial ||
      JSON.stringify(schoolCascade) !== initialCascade);

  // 注册 dirty 到离开守卫
  useEffect(() => {
    registerDirty(PAGE_KEY, dirty);
    return () => registerDirty(PAGE_KEY, false);
  }, [dirty, registerDirty]);

  async function handleSave() {
    setError(null);
    setSuccess(false);
    setSaving(true);
    try {
      const number = phoneBody.trim();
      const phone = !number ? "" : dial ? `+${dial} ${number}` : number;
      const verified = profile?.identity_school_verified === true;

      // Module D：学号仅已验证用户可写（未验证用户输入框隐藏，state 恒为初始值）
      let studentIdPayload: string | undefined;
      if (verified) {
        const sid = normalizeStudentId(studentId);
        if (!isStudentIdFormat(studentId)) {
          setError(t("setting.school.studentIdInvalid"));
          setSaving(false);
          return;
        }
        studentIdPayload = sid;
      }

      // 学校资料四 ID：只有变化才成组提交（后端要求成组且严格校验层级）
      const cascadeDirty = JSON.stringify(schoolCascade) !== initialCascade;
      let schoolIds: { college_id: number; major_id: number; grade_id: number; class_id: number } | undefined;
      if (verified && cascadeDirty) {
        if (
          schoolCascade.college_id == null || schoolCascade.major_id == null ||
          schoolCascade.grade_id == null || schoolCascade.class_id == null
        ) {
          setError(t("setting.school.incomplete"));
          setSaving(false);
          return;
        }
        schoolIds = {
          college_id: schoolCascade.college_id,
          major_id: schoolCascade.major_id,
          grade_id: schoolCascade.grade_id,
          class_id: schoolCascade.class_id,
        };
      }

      const updated = await updateProfile({
        display_name: displayName.trim(),
        real_name: realName.trim(),
        phone,
        gender: gender || "",
        birthday: birthday ? localInputToUtcIso(birthday) : "",
        bio: bio.trim(),
        ...(studentIdPayload !== undefined ? { student_id: studentIdPayload } : {}),
        ...(schoolIds ?? {}),
      });
      setProfile(updated);
      const nextCascade: SchoolCascadeValue = verified
        ? {
            college_id: updated.college_id ?? schoolCascade.college_id,
            major_id: updated.major_id ?? schoolCascade.major_id,
            grade_id: updated.grade_id ?? schoolCascade.grade_id,
            class_id: updated.class_id ?? schoolCascade.class_id,
          }
        : { ...EMPTY_SCHOOL_CASCADE };
      setSchoolCascade(nextCascade);
      setInitialCascade(JSON.stringify(nextCascade));
      setInitial(JSON.stringify({
        dn: displayName.trim(),
        rn: realName.trim(),
        si: studentId.trim(),
        dial,
        pb: phoneBody.trim(),
        g: gender,
        bd: birthday,
        bio: bio.trim(),
      }));
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (err) {
      setError(fieldErrors.capture(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <p className="px-4 text-[13px] text-muted-foreground">{t("common.loading")}</p>;
  }

  const isVerified = profile?.identity_school_verified === true;

  return (
    <SettingsPage
      title={t("setting.profile.pageTitle")}
      description={t("profile.personalInfoHint")}
    >
      {/* 头像 / 封面：独立接口即时生效，不计入 dirty（媒体控件保持上传器形态） */}
      <AvatarUploader
        avatarUrl={profile?.avatar_url ?? null}
        username={profile?.username ?? ""}
        onChanged={(url) => setProfile((p) => (p ? { ...p, avatar_url: url } : p))}
      />
      <BannerUploader
        bannerUrl={profile?.profile_banner ?? null}
        bannerColor={profile?.profile_banner_color ?? null}
        onChanged={({ banner_url, banner_color }) =>
          setProfile((p) =>
            p ? { ...p, profile_banner: banner_url, profile_banner_color: banner_color } : p
          )
        }
      />

      <SettingsSection title={t("setting.profile.basicInfoTitle")}>
        <TextFieldRow
          id="pf-displayName"
          label={t("admin.profile.displayName")}
          value={displayName}
          onChange={setDisplayName}
          placeholder={t("admin.profile.displayNamePlaceholder")}
          field="display_name"
          error={fe.display_name}
        />
        <TextFieldRow
          id="pf-realName"
          label={t("admin.profile.realName")}
          value={realName}
          onChange={setRealName}
          placeholder={t("admin.profile.realNamePlaceholder")}
          field="real_name"
          error={fe.real_name}
        />
        {/* Module D：学号仅学校身份已验证用户可见（社会成员完全隐藏） */}
        {isVerified && (
          <TextFieldRow
            id="pf-studentId"
            label={t("admin.profile.studentId")}
            value={studentId}
            onChange={(v) => setStudentId(v.replace(/\D/g, "").slice(0, 11))}
            placeholder={t("admin.profile.studentIdPlaceholder")}
            maxLength={11}
            field="student_id"
            error={fe.student_id}
          />
        )}

        {/* 手机号：区号选择 + 号码输入，同属一行 HIG 表单行 */}
        <div
          data-field="phone"
          className="px-4 py-3.5 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45"
        >
          <div className="text-[15px] font-medium leading-snug text-foreground">
            {t("admin.profile.phone")}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="w-40 shrink-0">
              <SearchableSelect
                value={dial}
                onChange={setDial}
                options={dialOptions}
                placeholder={t("setting.profile.phoneDialCode")}
                ariaLabel={t("setting.profile.phoneDialCode")}
              />
            </div>
            <input
              id="pf-phone"
              type="tel"
              aria-invalid={!!fe.phone}
              value={phoneBody}
              onChange={(e) => setPhoneBody(e.target.value)}
              placeholder={t("setting.profile.phonePlaceholder")}
              className="h-9 flex-1 rounded-lg bg-black/[0.045] px-3 text-[15px] text-foreground outline-none ring-1 ring-transparent transition placeholder:text-muted-foreground/60 focus:bg-white focus:ring-sky-400/60 dark:bg-white/[0.06] dark:focus:bg-white/10"
            />
          </div>
          {fe.phone ? <p className="mt-1.5 text-[12px] text-destructive">{fe.phone}</p> : null}
        </div>

        <SettingsValueRow
          label={t("admin.profile.email")}
          value={profile?.email ?? ""}
          description={t("admin.profile.emailReadonly")}
        />

        <SettingsRow
          label={t("setting.profile.gender")}
          control={
            <SelectControl
              value={gender}
              onChange={setGender}
              ariaLabel={t("setting.profile.gender")}
              options={[
                { value: "", label: t("setting.profile.genderPlaceholder") },
                { value: "male", label: t("setting.profile.genderMale") },
                { value: "female", label: t("setting.profile.genderFemale") },
                { value: "hidden", label: t("setting.profile.genderHidden") },
              ]}
            />
          }
        />
        <TextFieldRow
          id="pf-birthday"
          label={t("setting.profile.birthday")}
          value={birthday ? birthday.slice(0, 10) : ""}
          onChange={(v) => setBirthday(v ? `${v}T00:00` : "")}
          placeholder={t("setting.profile.birthdayPlaceholder")}
          type="date"
          field="birthday"
          error={fe.birthday}
        />
        <TextFieldRow
          id="pf-bio"
          label={t("setting.profile.bio")}
          value={bio}
          onChange={setBio}
          placeholder={t("setting.profile.bioPlaceholder")}
          maxLength={140}
          field="bio"
          error={fe.bio}
        />

        <SettingsSaveBar
          saving={saving}
          saved={success && !error}
          error={error}
          disabled={!dirty}
          savedLabel={t("setting.saved")}
          onSave={() => void handleSave()}
          saveLabel={t("setting.saveChanges")}
        />
      </SettingsSection>

      {/* 徽章预览：仅展示不可编辑；维护入口在后台用户详情页 */}
      <SettingsSection
        title={t("setting.profile.badgesPreview")}
        footer={t("setting.profile.badgesPreviewHint")}
      >
        <div className="flex min-h-11 flex-wrap items-center gap-1.5 px-4 py-3.5">
          {badges.length > 0 ? (
            <BadgeList badges={badges} />
          ) : (
            <span className="text-[13px] text-muted-foreground">{t("setting.profile.badgesEmpty")}</span>
          )}
        </div>
      </SettingsSection>

      {/* Module D：学校资料编辑（仅已验证用户；四 ID 成组提交，后端严格校验层级） */}
      {isVerified && (
        <SettingsSection
          title={t("setting.school.profileSection")}
          footer={t("setting.school.profileSectionHint")}
        >
          <div className="px-4 py-3.5">
            <SchoolCascadeSelects value={schoolCascade} onChange={setSchoolCascade} />
          </div>
        </SettingsSection>
      )}

      {/* Module D：学校身份验证（四态流转；未验证用户提交申请入口） */}
      <SchoolVerifyCard />

      {/* 个人主页二维码：扫码直达 /{locale}/u/{username} */}
      {profile?.username && (
        <SettingsSection title={t("setting.profile.qrTitle")} footer={t("setting.profile.qrHint")}>
          <div className="flex flex-col items-center gap-3 px-4 py-5">
            <div className="rounded-xl bg-white p-3 shadow-[0_1px_3px_rgba(0,0,0,0.12)]">
              <QRCodeSVG
                value={`${window.location.origin}/${locale}/u/${encodeURIComponent(profile.username)}`}
                size={168}
                level="M"
                includeMargin={false}
              />
            </div>
            <p className="break-all text-center text-[13px] text-muted-foreground">
              {`${window.location.origin}/${locale}/u/${profile.username}`}
            </p>
          </div>
        </SettingsSection>
      )}
    </SettingsPage>
  );
}
