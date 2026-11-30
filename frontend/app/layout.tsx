import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import Script from "next/script";
import "@/app/globals.css";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { MotionPreferenceProvider } from "@/components/shared/MotionPreferenceProvider";
import { antiDebugScript } from "@/lib/antiDebug";
import { defaultLocale } from "@/lib/i18n";
import { EMPTY_SITE_CONFIG, fetchSiteConfig } from "@/lib/api/site";
import { pickI18n } from "@/lib/i18n-text";

/**
 * 根 layout：所有路由（含 / 和 /admin）共享
 * 负责 <html><body>、防 FOUC 主题脚本、全局 CSS
 * 读取 proxy.ts 生成的 CSP nonce（x-nonce），因此全站为动态渲染
 * 各子 layout（[locale] / admin）负责具体的 Provider 与框架
 *
 * 字体策略（规范 §7-5）：严禁下载任何 web 字体（无 next/font、无 @font-face），
 * 完全复用客户端本机系统字体（globals.css --font-sans 系统字体栈）。
 */

/** 全局 metadata：站点名与描述来自 site_config，后台可改。
 *
 * 注意 Next 的 title.template 只套用子段提供的标题，layout 自己的 default
 * 不会再被自身 template 套用，于是 [locale] 各页的标题后缀会一路回落到本层。
 * 本层若把 name 固定成 defaultLocale，日/韩/欧语页面就会出现
 * “日本語タイトル | 广东第二师范学院计算机协会” 这样的中文尾巴。
 * 因此这里按 proxy.ts 注入的 x-locale 取对应语种的站名。
 */
export async function generateMetadata(): Promise<Metadata> {
  const site = await fetchSiteConfig().catch(() => EMPTY_SITE_CONFIG);
  const h = await headers();
  const lang = h.get("x-locale") ?? defaultLocale;
  const name = pickI18n(site.brand.name, lang) || site.brand.short_name || "GDUECA";
  const description =
    pickI18n(site.brand.description, lang) || pickI18n(site.brand.tagline, lang);
  return {
    // template 用 `%s`：站点名后缀由各子 layout（[locale] / admin / login 等）自己声明。
    // 这里若再追加一次 name，Next 会把 layout 自身的 default 跳过、只套上层 template，
    // 首页与「无独立标题」的子页就会渲染成「站名 | 站名」这种重复标题。
    title: { default: name, template: `%s` },
    description,
  };
}

/* viewportFit: "cover" 让页面延伸到刘海/手势条区域，
 * 配合 env(safe-area-inset-*) 才能读取到非零安全区（页脚底部适配手势条）。 */
export const viewport: Viewport = {
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const h = await headers();
  // x-nonce 在 Next 16 的 RSC 请求头里可能为空；从同请求的 CSP 头解析兜底，
  // 否则 beforeInteractive 首帧脚本会带空 nonce 被 CSP 拦截（主题/减弱动画预置失效）。
  const csp = h.get("content-security-policy") ?? "";
  const nonce = h.get("x-nonce") || csp.match(/'nonce-([^']+)'/)?.[1];
  // 减弱动画偏好同时写入 Cookie，服务端首帧就能给 <html> 打标记，
  // 避免依赖可能被 CSP/缓存拦下的内联脚本。
  const reduceMotion = (await cookies()).get("gdueca-reduce-motion")?.value === "1";
  // 全站反调试脚本：默认关闭（收益小、长期损害线上排障）；显式 ENABLE_ANTIDEBUG=1 才启用
  const antiDebug =
    process.env.NODE_ENV === "production" && process.env.ENABLE_ANTIDEBUG === "1"
      ? antiDebugScript()
      : null;
  // <html lang>：proxy.ts 按 URL 首段注入 x-locale（非 locale 路由如 /admin 回退默认 zh-cn）；
  // 客户端导航切换语言时由 [locale] layout 的 HtmlLangSync 同步
  const lang = h.get("x-locale") ?? defaultLocale;
  return (
    <html
      lang={lang}
      className="h-full antialiased"
      data-reduce-motion={reduceMotion ? "1" : undefined}
      suppressHydrationWarning
    >
      <head>
        {/* 防 FOUC 主题/减弱动画初始化：由 next/script 在 hydration 前注入；
            必须传真实 nonce（见上方从 CSP 解析的兜底），否则会被 CSP 拦截。 */}
        <Script
          id="gdueca-theme-init"
          strategy="beforeInteractive"
          nonce={nonce}
          suppressHydrationWarning
        >
          {`(function(){try{var s=localStorage.getItem('gdueca-theme');var t=s||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');if(t==='dark')document.documentElement.classList.add('dark');var ss=localStorage.getItem('gdueca-theme-style');if(ss&&/^[a-z][a-z0-9-]{0,31}$/.test(ss)){document.documentElement.setAttribute('data-theme-style',ss);}else{document.documentElement.setAttribute('data-theme-style','apple');}var dp=localStorage.getItem('gdueca-display');if(dp){var d=JSON.parse(dp);if(d&&d.reduce_motion){document.documentElement.classList.add('reduce-motion');document.documentElement.setAttribute('data-reduce-motion','1');}}if(sessionStorage.getItem('gdueca-inbound-v1')==='1')document.documentElement.setAttribute('data-entry','skip');var hc=navigator.hardwareConcurrency||0;var dm=navigator.deviceMemory||0;var low=(hc>0&&hc<=4)||(dm>0&&dm<=4)||matchMedia('(update: slow)').matches||window.innerWidth<=1280;if(low)document.documentElement.setAttribute('data-perf','low');}catch(e){}})();`}
        </Script>
        {antiDebug && (
          // 全站反调试（仅生产，可用 DISABLE_ANTIDEBUG=1 关闭）：纯 debugger 语句，CSP 安全。
          // 用 beforeInteractive 直接渲进初始 HTML（与主题脚本一致，CSP 下最稳，保护更早启动）
          <Script id="gdueca-ad" strategy="beforeInteractive" nonce={nonce} suppressHydrationWarning>
            {antiDebug}
          </Script>
        )}
      </head>
      <body className="min-h-full flex flex-col bg-background">
        <ThemeProvider>
          <MotionPreferenceProvider>{children}</MotionPreferenceProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
