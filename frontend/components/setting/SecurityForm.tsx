"use client";

/**
 * SecurityForm —— 账号安全（HIG 版，操作逻辑对齐 /admin）
 *
 * a) 用户名：只读展示（注册确认后永久不可修改，后端同样拒绝）
 * b) 密码：旧密码 / 新密码 / 确认（PasswordInput 眼睛切换）+ 强度提示，
 *    POST /api/auth/change-password；强制旧密码，不提供邮箱验证码绕过入口；
 *    「保留当前设备登录」用 HIG 开关（取消 = 全部会话含本机强制下线）
 * c) 一次性安全恢复码
 *
 * 操作逻辑：密码为一次性动作表单，底部保存条承载提交与结果反馈（成功 / 字段级错误就地显示）；
 * 不再弹 Toast、不跳转（除非全部会话被下线需重新登录）。
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import { useI18n } from "@/i18n/provider";
import { useLocalizedPath } from "@/lib/navigation";
import { PasswordInput } from "@/components/ui/password-input";
import {
  SettingsPage,
  SettingsRow,
  SettingsSaveBar,
  SettingsSection,
  SettingsValueRow,
  Switch,
} from "@/components/ui/hig";
import { fetchProfile, changePassword } from "@/lib/api/auth";
import { clearLocalSession } from "@/lib/auth";
import { meetsPasswordPolicy, passwordClassCount } from "@/lib/passwordPolicy";
import { RecoveryCodesCard } from "./RecoveryCodesCard";
import { cn } from "@/lib/utils";
import { useServerFieldErrors } from "@/lib/hooks/useServerFieldErrors";
import { FieldError } from "@/components/ui/field-error";

/** 密码强度：不满足强口令策略为 weak，满足后按长度 / 字符类别区分 medium / strong */
function passwordStrength(pwd: string): "weak" | "medium" | "strong" {
  if (!meetsPasswordPolicy(pwd)) return "weak";
  return pwd.length >= 14 && passwordClassCount(pwd) === 4 ? "strong" : "medium";
}

/** 后端请求体字段名（data-field 对位，与 1001 data.errors[].field 一致） */
type PasswordField = "old_password" | "new_password" | "confirm_password";

export function SecurityForm() {
  const { t } = useI18n();
  const router = useRouter();
  const lp = useLocalizedPath();

  // 当前用户名（只读展示）
  const [currentUsername, setCurrentUsername] = useState("");
  const [loading, setLoading] = useState(true);

  // 密码修改
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  // 保留当前设备登录（默认勾选；取消 = 全部会话含本机强制下线）
  const [keepCurrentDevice, setKeepCurrentDevice] = useState(true);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const passwordFields = useServerFieldErrors<PasswordField>({ fallback: t("account.passwordSaveError") });
  const pfe = passwordFields.errors;
  const [passwordSuccess, setPasswordSuccess] = useState(false);

  useEffect(() => {
    fetchProfile()
      .then((p) => setCurrentUsername(p.username))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  /** 前端预校验：按字段返回错误（与后端字段名一致，行内展示） */
  function validatePassword(
    oldp: string,
    newp: string,
    confirm: string
  ): Partial<Record<PasswordField, string>> {
    const errs: Partial<Record<PasswordField, string>> = {};
    if (!oldp) errs.old_password = t("account.oldPasswordRequired");
    if (!meetsPasswordPolicy(newp)) errs.new_password = t("account.passwordTooShort");
    else if (newp === oldp) errs.new_password = t("account.passwordSame");
    if (newp !== confirm) errs.confirm_password = t("account.passwordMismatch");
    return errs;
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (passwordFields.set(validatePassword(oldPassword, newPassword, confirmPassword))) return;
    setPasswordSaving(true);
    setPasswordError(null);
    setPasswordSuccess(false);
    try {
      const res = await changePassword({
        old_password: oldPassword,
        new_password: newPassword,
        confirm_password: confirmPassword,
        keep_current_device: keepCurrentDevice,
      });
      if (res.current_session_revoked) {
        // 全部会话（含本机）已下线：清除本地会话并跳转登录页
        clearLocalSession();
        router.replace(lp("/login"));
        return;
      }
      setPasswordSuccess(true);
      setOldPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setTimeout(() => setPasswordSuccess(false), 2500);
    } catch (err2) {
      setPasswordError(passwordFields.capture(err2));
    } finally {
      setPasswordSaving(false);
    }
  }

  const strength = newPassword ? passwordStrength(newPassword) : null;

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <SettingsPage title={t("setting.security.title")}>
      {/* a) 用户名（只读：注册确认后永久不可修改） */}
      <SettingsSection title={t("account.usernameSection")}>
        <SettingsValueRow
          label={t("account.currentUsername")}
          value={currentUsername}
          description={t("account.usernameImmutable")}
        />
      </SettingsSection>

      {/* b) 密码 */}
      <SettingsSection title={t("account.passwordSection")} footer={t("account.passwordRule")}>
        <form
          id="security-password-form"
          {...passwordFields.rootProps}
          onSubmit={handlePasswordSubmit}
          noValidate
        >
          <PasswordRow
            id="sec-oldPassword"
            label={t("account.oldPassword")}
            value={oldPassword}
            onChange={(v) => {
              setOldPassword(v);
              setPasswordError(null);
            }}
            placeholder={t("account.oldPasswordPlaceholder")}
            autoComplete="current-password"
            invalid={!!pfe.old_password}
            field="old_password"
          >
            <FieldError>{pfe.old_password}</FieldError>
          </PasswordRow>

          <PasswordRow
            id="sec-newPassword"
            label={t("account.newPassword")}
            value={newPassword}
            onChange={(v) => {
              setNewPassword(v);
              setPasswordError(null);
            }}
            placeholder={t("account.newPasswordPlaceholder")}
            autoComplete="new-password"
            invalid={!!pfe.new_password}
            field="new_password"
          >
            {strength && (
              <div className="mt-2 flex items-center gap-2">
                <div className="flex flex-1 gap-1">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className={cn(
                        "h-1.5 flex-1 rounded-full transition-colors",
                        strength === "weak" && (i === 0 ? "bg-red-500" : "bg-muted"),
                        strength === "medium" && (i <= 1 ? "bg-yellow-500" : "bg-muted"),
                        strength === "strong" && "bg-green-500"
                      )}
                    />
                  ))}
                </div>
                <span
                  className={cn(
                    "text-[12px] font-medium",
                    strength === "weak" && "text-red-500",
                    strength === "medium" && "text-yellow-500",
                    strength === "strong" && "text-green-500"
                  )}
                >
                  {t(`account.strength.${strength}`)}
                </span>
              </div>
            )}
            <FieldError>{pfe.new_password}</FieldError>
          </PasswordRow>

          <PasswordRow
            id="sec-confirmPassword"
            label={t("account.confirmPassword")}
            value={confirmPassword}
            onChange={(v) => {
              setConfirmPassword(v);
              setPasswordError(null);
            }}
            placeholder={t("account.confirmPasswordPlaceholder")}
            autoComplete="new-password"
            invalid={!!pfe.confirm_password}
            field="confirm_password"
          >
            <FieldError>{pfe.confirm_password}</FieldError>
          </PasswordRow>

          <SettingsRow
            label={t("account.keepCurrentDevice")}
            description={t("account.keepCurrentDeviceHint")}
            control={
              <Switch
                checked={keepCurrentDevice}
                onChange={setKeepCurrentDevice}
                label={t("account.keepCurrentDevice")}
              />
            }
          />
        </form>

        <SettingsSaveBar
          saving={passwordSaving}
          saved={passwordSuccess && !passwordError}
          error={passwordError}
          savedLabel={t("account.passwordUpdated")}
          onSave={() => {
            // 复用表单校验路径：直接触发 submit
            const form = document.getElementById("security-password-form") as HTMLFormElement | null;
            form?.requestSubmit();
          }}
          saveLabel={t("account.save")}
          disabled={!oldPassword && !newPassword && !confirmPassword}
        />
      </SettingsSection>

      {/* c) 一次性安全恢复码（V0.5.8 §4 账号兜底找回密钥，并含绑定邮箱/手机号入口） */}
      <RecoveryCodesCard />
    </SettingsPage>
  );
}

/** 密码类表单行：标签在上、输入整行，错误与强度指示在下方 */
function PasswordRow({
  id,
  label,
  value,
  onChange,
  placeholder,
  autoComplete,
  invalid,
  field,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoComplete?: string;
  invalid?: boolean;
  field: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-field={field}
      className="px-4 py-3.5 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45"
    >
      <label htmlFor={id} className="text-[15px] font-medium leading-snug text-foreground">
        {label}
      </label>
      <div className="mt-2">
        <PasswordInput
          id={id}
          aria-invalid={invalid}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
        />
      </div>
      {children}
    </div>
  );
}
