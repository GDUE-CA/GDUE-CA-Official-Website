"use client";

/**
 * /login - 统一登录入口（管理员 / 普通成员 / Break-Glass 共用）
 * 多语言路由：/zh-cn/login、/en-us/login 等（经 next.config 重写到本页）
 *
 * 设计（V1.0 重构）：左侧品牌板 + 右侧表单的现代登录页
 * - 桌面 ≥1024px：左 46% 品牌区（深色天蓝渐变 + 网格 + 光晕），右侧固定宽表单列
 * - 移动 / 平板竖屏：单列，顶部紧凑品牌条，表单居中
 * - 主题色沿用项目 sky 主色，深浅色模式自适应
 *
 * 账号体系：
 * - 单输入框「邮箱或用户名」：含 @ 视为邮箱，其余视为用户名，后端 /api/auth/login 两者都支持
 * - 二次验证 / 重发验证码同样按同一规则拆分身份字段
 *
 * 交互与逻辑保持原样：
 * - 登录成功 → BG 初始化向导 / 强制改密 / 补设安全问题 / 回跳 / 管理员选择入口 / 成员个人设置
 * - 防爆破首封警告、第三方登录开关、2FA 邮箱验证码、语言切换
 */
import { useState, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import ShieldCheck from "@/assets/icons/status/shield-check.svg";
import ArrowLeft from "@/assets/icons/navigation/arrow-left.svg";
import ArrowRight from "@/assets/icons/navigation/arrow-right.svg";
import Github from "@/assets/icons/brand/github.svg";
import Apple from "@/assets/icons/brand/apple.svg";
import Chrome from "@/assets/icons/brand/chrome.svg";
import LayoutGrid from "@/assets/icons/navigation/layout-grid.svg";
import UserPlus from "@/assets/icons/user/user-plus.svg";
import LayoutDashboard from "@/assets/icons/navigation/layout-dashboard.svg";
import Home from "@/assets/icons/navigation/home.svg";
import Check from "@/assets/icons/action/check.svg";
import Globe from "@/assets/icons/navigation/globe.svg";
import UserRound from "@/assets/icons/user/user-round.svg";
import LockIcon from "@/assets/icons/status/lock.svg";
import XCircle from "@/assets/icons/status/x-circle.svg";
import AlertTriangle from "@/assets/icons/status/alert-triangle.svg";
import { useI18n } from "@/i18n/provider";
import { useAdminLocale } from "@/app/admin/AdminProviders";
import { useLocalizedPath } from "@/lib/navigation";
import { localeDisplayName, urlLangToLocale, type Locale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { LanguagePopover } from "@/components/layout/LanguagePopover";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/hig";
import { login, login2FAVerify, login2FAResend } from "@/lib/api/auth";
import { listPublicOAuthChannels } from "@/lib/api/oauth";
import { ApiError } from "@/lib/api/client";
import { BizCode } from "@/types/response";
import { getSession, isAdminRole, saveSession } from "@/lib/auth";
import type { LoginResponse, OAuthProvider } from "@/types/api";

/** 登录后的默认落地页：管理员 → 后台仪表盘；普通成员 → 个人设置（均带 locale 前缀） */
function homeFor(role: string | undefined, locale: Locale) {
  return isAdminRole(role) ? `/${locale}/admin/dashboard` : `/${locale}/setting/profile`;
}

/**
 * 解析登录后回跳地址（/admin/** 守卫携带 next、/setting/** 守卫携带 returnUrl）。
 * 仅接受站内相对路径（以单个 / 开头），拒绝 //、\ 与绝对 URL，防开放重定向。
 */
function parseReturnTarget(): string | null {
  const raw =
    new URLSearchParams(window.location.search).get("returnUrl") ??
    new URLSearchParams(window.location.search).get("next");
  if (!raw) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  return raw;
}

/**
 * 身份字段拆分：输入含 @ 按邮箱提交（统一小写），否则按用户名提交。
 * 后端 LoginRequest / 2FA 请求都接受 username 或 email 二选一。
 */
function identityFields(raw: string): { username?: string; email?: string } {
  const v = raw.trim();
  if (v.includes("@")) return { email: v.toLowerCase() };
  return { username: v };
}

/** 语言切换：按钮样式 + 地球矢量图标 + 语言浮层 */
function LoginLocaleSwitcher() {
  const { locale } = useAdminLocale();
  const [open, setOpen] = useState(false);
  return (
    <LanguagePopover
      open={open}
      onOpenChange={setOpen}
      anchor={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Language"
          className="h-9 gap-1.5 rounded-lg px-2.5 text-muted-foreground hover:text-foreground"
          onClick={() => setOpen(true)}
        >
          <Globe className="h-4 w-4" />
          <span className="text-[13px]">{localeDisplayName(locale)}</span>
        </Button>
      }
    />
  );
}

/** 第三方登录渠道品牌图标（仅展示用） */
const PROVIDER_ICONS: Record<OAuthProvider, React.ReactNode> = {
  github: <Github className="h-4 w-4" />,
  microsoft: <LayoutGrid className="h-4 w-4" />,
  apple: <Apple className="h-4 w-4" />,
  google: <Chrome className="h-4 w-4" />,
};

/** 左侧品牌板（仅桌面显示）：深色天蓝渐变 + 网格 + 光晕，纯 CSS 绘制 */
function BrandPanel() {
  const { t } = useI18n();
  return (
    <aside className="relative hidden w-[46%] max-w-[760px] shrink-0 flex-col justify-between overflow-hidden bg-sky-950 p-12 text-white lg:flex xl:p-16">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 -top-28 h-[520px] w-[520px] rounded-full bg-sky-500/30 blur-[120px]" />
        <div className="absolute -bottom-36 -right-10 h-[460px] w-[460px] rounded-full bg-cyan-400/20 blur-[120px]" />
        <div
          className="absolute inset-0 opacity-[0.06]"
          style={{
            backgroundImage:
              "linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)",
            backgroundSize: "56px 56px",
            maskImage: "radial-gradient(ellipse at 30% 20%, #000 25%, transparent 75%)",
            WebkitMaskImage: "radial-gradient(ellipse at 30% 20%, #000 25%, transparent 75%)",
          }}
        />
      </div>

      <div className="relative flex items-center gap-3">
        <div className="grid h-11 w-11 place-items-center rounded-2xl bg-white/10 ring-1 ring-inset ring-white/25 backdrop-blur">
          <span className="text-[15px] font-semibold tracking-tight">CA</span>
        </div>
        <div>
          <p className="text-[13px] font-semibold tracking-[0.18em]">GDUE · CA</p>
          <p className="mt-0.5 text-[10px] tracking-[0.2em] text-white/45">EST. 2008</p>
        </div>
      </div>

      <div className="relative max-w-[420px]">
        <p className="text-[11px] font-medium uppercase tracking-[0.32em] text-white/40">
          Computer Association
        </p>
        <h2 className="mt-6 text-[34px] font-semibold leading-[1.14] tracking-tight xl:text-[44px]">
          {t("admin.login.brandHeadline")}
        </h2>
        <p className="mt-5 max-w-[360px] text-[13px] leading-6 text-white/60">
          {t("admin.login.brandTagline")}
        </p>
      </div>

      <div className="relative flex items-center gap-3 text-[10px] uppercase tracking-[0.26em] text-white/40">
        <span>Code</span>
        <span className="h-1 w-1 rounded-full bg-white/25" />
        <span>Create</span>
        <span className="h-1 w-1 rounded-full bg-white/25" />
        <span>Share</span>
      </div>
    </aside>
  );
}

/** 移动端顶部品牌条：logo 方块 + 协会名 */
function MobileBrand() {
  const { t } = useI18n();
  return (
    <div className="mb-9 flex items-center gap-3 lg:hidden">
      <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm">
        <span className="text-[13px] font-semibold tracking-tight">CA</span>
      </div>
      <div className="min-w-0">
        <p className="text-[13px] font-semibold tracking-[0.14em]">GDUE · CA</p>
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {t("admin.login.brandTagline")}
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const { setLocale } = useAdminLocale();
  const lp = useLocalizedPath();
  /** 邮箱或用户名（单一输入框） */
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 登录选项
  const [rememberDevice, setRememberDevice] = useState(false);
  // 登录后回跳目标：/admin/** 守卫的 next、/setting/** 守卫的 returnUrl（挂载时解析一次）
  const [returnTarget, setReturnTarget] = useState<string | null>(null);
  // 第三方登录：已启用的渠道（后端开关控制显隐）
  const [oauthProviders, setOauthProviders] = useState<OAuthProvider[]>([]);
  // 首次封禁警告：登录失败返回 401 + 1013，data.first_ban=true 时显示警告
  const [firstBanWarning, setFirstBanWarning] = useState(false);
  // 管理员登录成功后选择入口：进入管理后台 / 官网首页（规格 §2.2）
  const [showAdminChoice, setShowAdminChoice] = useState(false);
  // V0.6.0 Issue7：邮箱验证码二次验证（陌生 IP/设备触发，密码已通过但未建立会话）
  const [pending2FA, setPending2FA] = useState(false);
  const [emailMasked, setEmailMasked] = useState<string | null>(null);
  const [code2FA, setCode2FA] = useState("");
  const [verifying2FA, setVerifying2FA] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  // 本次登录沿用了冷却期内刚发出的验证码（未新发邮件），提示用户查收先前那封
  const [codeReused, setCodeReused] = useState(false);

  useEffect(() => {
    setReturnTarget(parseReturnTarget());
  }, []);

  /** 从 URL 路径同步语言：访问 /en-us/login → 语言切换为 en-us（并写入 localStorage 记忆） */
  useEffect(() => {
    const urlLocale = pathname ? urlLangToLocale(pathname.split("/")[1] ?? "") : null;
    if (urlLocale && urlLocale !== locale) {
      setLocale(urlLocale);
    }
  }, [pathname, locale, setLocale]);

  /** 已登录用户直接进入回跳地址或对应首页（会话失效时目标页会再跳回登录页） */
  useEffect(() => {
    const session = getSession();
    if (session) router.replace(returnTarget ?? homeFor(session.role, locale));
  }, [router, locale, returnTarget]);

  /** 读取第三方渠道开关；URL 带 oauth_error=1 时展示失败提示 */
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("oauth_error")) {
      setError(t("admin.login.oauthError"));
    }
    listPublicOAuthChannels()
      .then((channels) =>
        setOauthProviders(
          channels.filter((c) => c.enabled).map((c) => c.provider)
        )
      )
      .catch(() => setOauthProviders([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 发起第三方授权：整页跳转后端 302 到授权页 */
  function startOAuth(provider: OAuthProvider) {
    setError(null);
    // 回跳优先取 next/returnUrl（未登录守卫携带），否则按角色落地
    const next = parseReturnTarget() ?? lp("/admin/dashboard");
    window.location.assign(
      `/api/oauth/${provider}/login?next=${encodeURIComponent(next)}`
    );
  }

  /** 二次验证码重发冷却倒计时 */
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(
      () => setResendCooldown((s) => (s <= 1 ? 0 : s - 1)),
      1000
    );
    return () => clearInterval(timer);
  }, [resendCooldown]);

  /**
   * 登录成功后的统一落地逻辑（login 与 2FA verify 共用）。
   * Break-Glass → 初始化向导/仪表盘；强制改密 → 改密页；补设安全问题 → 设置页；
   * 回跳目标优先；管理员弹入口选择；普通成员 → 个人设置。
   */
  function completeLogin(res: LoginResponse) {
    saveSession(
      {
        username: res.username,
        role: res.role,
        realnameVerified: res.realname_verified,
      },
      res.csrf_token
    );
    // Break-Glass 应急账号登录：根据是否已初始化跳转
    if (res.is_break_glass && res.must_setup) {
      router.replace(lp("/admin/setup"));
      return;
    }
    if (res.is_break_glass && !res.must_setup) {
      router.replace(lp("/admin/dashboard"));
      return;
    }
    // 初始 / 被重置的密码 → 强制改密
    if (res.must_change_password) {
      router.replace(lp("/admin/change-password"));
      return;
    }
    // 存量用户未设安全问题 → 强制补设 3 个安全问题
    if (res.must_set_security_questions) {
      router.replace(lp("/auth/setup-security-questions"));
      return;
    }
    // 有回跳目标 → 优先回跳（/admin/** 或 /setting/** 守卫携带的 next/returnUrl）
    if (returnTarget) {
      router.replace(returnTarget);
      return;
    }
    // 管理员（非 BG）登录成功且无回跳目标 → 让用户选择进入后台或官网首页（规格 §2.2）
    if (isAdminRole(res.role)) {
      setShowAdminChoice(true);
      return;
    }
    // 普通成员 → 个人设置
    router.replace(homeFor(res.role, locale));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const id = identifier.trim();
    if (!id || !password) return;
    setLoading(true);
    setError(null);
    setFirstBanWarning(false);
    try {
      const res = await login({
        ...identityFields(id),
        password,
        remember_device: rememberDevice,
      });
      // V0.6.0 Issue7：陌生 IP/设备触发邮箱验证码二次验证（响应不含会话 Cookie）
      if (res.requires_2fa) {
        setEmailMasked(res.email_masked ?? null);
        setCode2FA("");
        // 倒计时以后端实际发送时刻为准：新发 → 完整冷却；沿用旧码 → 剩余冷却
        setResendCooldown(Math.max(0, res.resend_after ?? 0));
        setCodeReused(res.code_sent === false);
        setPending2FA(true);
        return;
      }
      completeLogin(res);
    } catch (err) {
      // 登录被防爆破封禁（401 + BizCode.LoginBlocked=1013）：
      // 响应体 envelope.data.first_ban=true 表示首次进入封禁阶段，前端额外展示警告
      if (err instanceof ApiError && err.code === BizCode.LoginBlocked) {
        const envData = (err as ApiError).detail as
          | { data?: { first_ban?: boolean } }
          | undefined;
        if (envData?.data?.first_ban === true) {
          setFirstBanWarning(true);
        }
      }
      const msg = err instanceof Error ? err.message : t("admin.login.error");
      setError(msg);
    } finally {
      setPassword("");
      setLoading(false);
    }
  }

  /** 二次验证：提交 6 位邮箱验证码，成功后与登录共用落地逻辑 */
  async function handle2FAVerify(e: React.FormEvent) {
    e.preventDefault();
    if (code2FA.trim().length !== 6) return;
    setVerifying2FA(true);
    setError(null);
    try {
      const res = await login2FAVerify({
        ...identityFields(identifier),
        code: code2FA.trim(),
        remember_device: rememberDevice,
      });
      setPending2FA(false);
      completeLogin(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("admin.login.error");
      setError(msg);
    } finally {
      setVerifying2FA(false);
    }
  }

  /** 重发验证码：倒计时以后端返回的 resend_after 为准（发送成功才进入完整冷却） */
  async function handle2FAResend() {
    if (resendCooldown > 0 || resending) return;
    setResending(true);
    setError(null);
    try {
      const res = await login2FAResend(identityFields(identifier));
      setResendCooldown(Math.max(0, res.resend_after ?? 0));
      if (res.ok) {
        setCodeReused(false);
      } else {
        setError(res.message || t("admin.login.error"));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("admin.login.error");
      setError(msg);
    } finally {
      setResending(false);
    }
  }

  /** 放弃二次验证，返回登录表单重新输入凭据 */
  function exit2FA() {
    setPending2FA(false);
    setCode2FA("");
    setEmailMasked(null);
    setCodeReused(false);
    setResendCooldown(0);
    setError(null);
    setFirstBanWarning(false);
  }

  return (
    <div className="ui-select-none flex min-h-dvh bg-background text-foreground">
      {/* 左侧品牌板（桌面） */}
      <BrandPanel />

      {/* 右侧表单列 */}
      <section className="flex min-h-dvh w-full flex-col lg:w-auto lg:min-w-[480px] lg:flex-1 lg:border-l lg:border-border/60">
        <header className="flex items-center justify-between px-5 pt-5 sm:px-8 lg:px-10 lg:pt-8">
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="h-9 gap-1.5 rounded-lg px-2.5 text-[13px] text-muted-foreground hover:text-foreground lg:invisible"
          >
            <Link href={`/${locale}`}>
              <ArrowLeft className="h-4 w-4" />
              {t("admin.login.backToSite")}
            </Link>
          </Button>
          <LoginLocaleSwitcher />
        </header>

        <div className="flex flex-1 items-center justify-center px-5 py-8 sm:px-8 lg:px-10">
          <div className="w-full max-w-[392px]">
            <MobileBrand />

            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: "easeOut" }}
            >
              {pending2FA ? (
                <>
                  <div className="mb-6 grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <h1 className="text-[26px] font-semibold tracking-tight">
                    {t("admin.login.2fa.title")}
                  </h1>
                  <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
                    {emailMasked
                      ? t(codeReused ? "admin.login.2fa.subtitleReused" : "admin.login.2fa.subtitleWithEmail", { email: emailMasked })
                      : t("admin.login.2fa.subtitle")}
                  </p>

                  <form onSubmit={handle2FAVerify} className="mt-7 space-y-4" noValidate>
                    <div className="space-y-1.5">
                      <Label htmlFor="code2fa" className="text-[13px] text-muted-foreground">
                        {t("admin.login.2fa.codeLabel")}
                      </Label>
                      <Input
                        id="code2fa"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        placeholder={t("admin.login.2fa.codePlaceholder")}
                        maxLength={6}
                        autoFocus
                        value={code2FA}
                        onChange={(e) => setCode2FA(e.target.value.replace(/\D/g, ""))}
                        required
                        className="h-12 rounded-xl border-border/70 bg-muted/30 text-center text-[18px] font-medium tracking-[0.35em] shadow-none focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/25"
                      />
                    </div>

                    {error && (
                      <div
                        role="alert"
                        className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-[13px] leading-5 text-destructive"
                      >
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span className="min-w-0 break-words">{error}</span>
                      </div>
                    )}

                    <Button
                      type="submit"
                      disabled={verifying2FA || code2FA.trim().length !== 6}
                      className="h-12 w-full rounded-xl text-[15px] font-medium"
                      size="lg"
                    >
                      {verifying2FA ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          {t("admin.login.2fa.verifying")}
                        </>
                      ) : (
                        <>
                          {t("admin.login.2fa.verify")}
                          <ArrowRight className="ml-1.5 h-4 w-4" />
                        </>
                      )}
                    </Button>

                    <div className="flex items-center justify-between pt-1 text-[13px]">
                      <button
                        type="button"
                        onClick={handle2FAResend}
                        disabled={resendCooldown > 0 || resending}
                        className="text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {resending
                          ? t("admin.login.2fa.resending")
                          : resendCooldown > 0
                            ? `${t("admin.login.2fa.resend")} (${resendCooldown}s)`
                            : t("admin.login.2fa.resend")}
                      </button>
                      <button
                        type="button"
                        onClick={exit2FA}
                        className="text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {t("admin.login.2fa.back")}
                      </button>
                    </div>
                  </form>
                </>
              ) : (
                <>
                  <h1 className="text-[26px] font-semibold tracking-tight">
                    {t("admin.login.title")}
                  </h1>
                  <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
                    {t("admin.login.subtitle")}
                  </p>

                  <form onSubmit={handleSubmit} className="mt-7 space-y-4" noValidate>
                    <div className="space-y-1.5">
                      <Label htmlFor="identifier" className="text-[13px] text-muted-foreground">
                        {t("admin.login.username")}
                      </Label>
                      <div className="relative">
                        <UserRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
                        <Input
                          id="identifier"
                          autoComplete="username"
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder={t("admin.login.usernamePlaceholder")}
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          required
                          className="h-12 rounded-xl border-border/70 bg-muted/30 pl-10 text-[15px] shadow-none transition-colors focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/25"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="password" className="text-[13px] text-muted-foreground">
                        {t("admin.login.password")}
                      </Label>
                      <div className="relative">
                        <LockIcon className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
                        <PasswordInput
                          id="password"
                          autoComplete="current-password"
                          placeholder={t("admin.login.passwordPlaceholder")}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          required
                          className="h-12 rounded-xl border-border/70 bg-muted/30 pl-10 text-[15px] shadow-none transition-colors focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/25"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-xl border border-border/60 bg-muted/20 px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setRememberDevice((v) => !v)}
                        className="min-w-0 text-left text-[13px] leading-5 text-muted-foreground"
                      >
                        {t("admin.login.rememberDevice")}
                      </button>
                      <Switch
                        checked={rememberDevice}
                        onChange={setRememberDevice}
                        label={t("admin.login.rememberDevice")}
                      />
                    </div>

                    {firstBanWarning && (
                      <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-[13px] leading-5 text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span className="min-w-0 break-words">{t("admin.login.firstBanWarning")}</span>
                      </div>
                    )}

                    {error && (
                      <div
                        role="alert"
                        className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-[13px] leading-5 text-destructive"
                      >
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span className="min-w-0 break-words">{error}</span>
                      </div>
                    )}

                    <Button
                      type="submit"
                      disabled={loading}
                      className="h-12 w-full rounded-xl text-[15px] font-medium shadow-sm"
                      size="lg"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          {t("admin.login.submitting")}
                        </>
                      ) : (
                        <>
                          {t("admin.login.submit")}
                          <ArrowRight className="ml-1.5 h-4 w-4" />
                        </>
                      )}
                    </Button>
                  </form>

                  {/* 第三方登录：仅展示后端已启用的渠道 */}
                  {oauthProviders.length > 0 && (
                    <>
                      <div className="my-5 flex items-center gap-3">
                        <span className="h-px flex-1 bg-border/70" />
                        <span className="text-[11px] text-muted-foreground">
                          {t("admin.login.oauthDivider")}
                        </span>
                        <span className="h-px flex-1 bg-border/70" />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {oauthProviders.map((p) => (
                          <Button
                            key={p}
                            type="button"
                            variant="outline"
                            onClick={() => startOAuth(p)}
                            className="h-11 gap-2 rounded-xl border-border/70 text-[13px] font-normal"
                          >
                            {PROVIDER_ICONS[p]}
                            <span className="capitalize">{p}</span>
                          </Button>
                        ))}
                      </div>
                    </>
                  )}

                  {/* 忘记密码 + 注册账号 */}
                  <div className="mt-5 flex items-center justify-between text-[13px]">
                    <Link
                      href={lp("/forgot-password")}
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {t("admin.login.forgotPassword")}
                    </Link>
                    <Link
                      href={lp("/auth/register")}
                      className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      {t("auth.login.toRegister")}
                    </Link>
                  </div>
                </>
              )}
            </motion.div>
          </div>
        </div>

        <footer className="flex items-center justify-between gap-3 px-5 pb-6 text-[11px] text-muted-foreground/70 sm:px-8 lg:px-10">
          <span>© 2026 GDUE · CA</span>
          <Button
            asChild
            variant="link"
            size="sm"
            className="hidden h-auto p-0 text-[11px] text-muted-foreground/70 lg:inline-flex"
          >
            <Link href={`/${locale}`}>{t("admin.login.backToSite")}</Link>
          </Button>
        </footer>
      </section>

      {/* 管理员登录成功后选择入口（规格 §2.2）：进入管理后台 / 官网首页 */}
      <AnimatePresence>
        {showAdminChoice && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ scale: 0.96, opacity: 0, y: 8 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.96, opacity: 0, y: 8 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="w-full max-w-[420px] rounded-2xl border border-border/70 bg-background p-6 shadow-2xl"
            >
              <div className="mb-6 text-center">
                <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-600 ring-1 ring-inset ring-emerald-500/20 dark:text-emerald-400">
                  <Check className="h-6 w-6" />
                </div>
                <h2 className="text-[19px] font-semibold tracking-tight">
                  {t("admin.login.choiceTitle")}
                </h2>
                <p className="mt-1.5 text-[13px] text-muted-foreground">
                  {t("admin.login.choiceSubtitle")}
                </p>
              </div>
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => router.replace(lp("/admin/dashboard"))}
                  className="flex w-full items-center gap-3 rounded-xl border border-border/70 bg-muted/20 px-4 py-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <LayoutDashboard className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 text-[14px] font-medium">
                    {t("admin.login.choiceAdmin")}
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
                <button
                  type="button"
                  onClick={() => router.replace(`/${locale}`)}
                  className="flex w-full items-center gap-3 rounded-xl border border-border/70 bg-muted/20 px-4 py-3.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                    <Home className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 text-[14px] font-medium">
                    {t("admin.login.choiceHome")}
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
