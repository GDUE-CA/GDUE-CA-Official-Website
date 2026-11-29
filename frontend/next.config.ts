import type { NextConfig } from "next";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Next.js 配置文件
 * - Turbopack 构建工具（Next.js 16 默认启用）
 * - 图片优化配置
 * - 安全响应头（CSP 由 proxy.ts 按请求生成 nonce 后下发）
 * - /api、/uploads 同源反代到 FastAPI 后端
 * - i18n：启动时扫描 i18n/messages/*.json，自动生成语言列表与 rewrites 正则
 *   （规范 §3-2：前端自动扫描 message 目录，禁止硬编码语言列表）
 */

/** 后端地址（仅服务端使用，不暴露给浏览器） */
const BACKEND_URL = (process.env.BACKEND_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

/** 本机非回环网卡地址（IPv4 + IPv6）：dev 跨源白名单用，避免写死内网拓扑 */
function localInterfaceHosts(): string[] {
  try {
    const hosts: string[] = [];
    for (const list of Object.values(os.networkInterfaces())) {
      for (const net of list ?? []) {
        if (!net.internal) hosts.push(net.address);
      }
    }
    return hosts;
  } catch {
    return [];
  }
}

/**
 * 本机 Tailscale 地址（100.x + MagicDNS 域名 + 同 tailnet 的 *.ts.net 通配）。
 * Windows 上 100.64.0.0/10 这一段不一定会出现在 os.networkInterfaces()
 * （网卡常只报 APIPA 169.254.x 与 fe80），但 dev 联调常用它从手机/外网回连，
 * 所以单独问一次 tailscaled；没装、未登录、命令超时都只是返回空数组。
 */
function tailscaleHosts(): string[] {
  if (process.env.NODE_ENV === "production") return [];
  try {
    const raw = execFileSync("tailscale", ["status", "--json"], {
      timeout: 2500,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const data = JSON.parse(raw) as {
      TailscaleIPs?: string[];
      Self?: { DNSName?: string };
    };
    const hosts = [...(data.TailscaleIPs ?? [])];
    const dns = (data.Self?.DNSName ?? "").replace(/\.$/, "");
    if (dns) {
      hosts.push(dns);
      const suffix = dns.split(".").slice(1).join(".");
      if (suffix) hosts.push(`*.${suffix}`);
    }
    return hosts;
  } catch {
    return [];
  }
}

/**
 * 跨域直连后端（NEXT_PUBLIC_API_BASE_URL）且 Cookie 为 SameSite=Strict 时，
 * 只有同一注册域的子域能携带会话。生产构建直接失败（审计项 P2-07），
 * 避免运维误配后"登录成功但立刻 401"；dev 仅告警。
 */
function assertSameSiteApiBase(apiBase: string, siteUrl: string): void {
  let api: URL;
  let site: URL;
  try {
    api = new URL(apiBase);
    site = new URL(siteUrl);
  } catch {
    console.warn("[config] NEXT_PUBLIC_SITE_URL / NEXT_PUBLIC_API_BASE_URL 不是合法 URL，跳过跨域检查");
    return;
  }
  const registrable = (h: string) => h.split(".").slice(-2).join(".");
  if (api.hostname === site.hostname) return;
  if (registrable(api.hostname) === registrable(site.hostname)) return;

  const msg =
    `NEXT_PUBLIC_API_BASE_URL (${api.hostname}) 与站点 (${site.hostname}) 跨注册域：` +
    "SameSite=Strict 会让浏览器不发送会话 Cookie（表现为登录后立刻 401），" +
    "且绕过同源反代的限流与审计。请改用同源 /api 反代，或部署在同一注册域。";
  if (process.env.NODE_ENV === "production") {
    throw new Error(`[config] ${msg}`);
  }
  console.warn(`[config] ${msg}`);
}

{
  const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "";
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "";
  if (apiBase && siteUrl) assertSameSiteApiBase(apiBase, siteUrl);
}

/** i18n 语言文件目录（只读扫描，生成由 scripts/generate-locales.mjs 负责） */
const MESSAGES_DIR = path.join(__dirname, "i18n", "messages");

/** 扫描 messages 目录得到 locale 列表：zh-cn 固定置顶，其余按字典序 */
function scanLocales(): string[] {
  const ids = fs
    .readdirSync(MESSAGES_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""));
  const rest = ids.filter((l) => l !== "zh-cn").sort((a, b) => (a < b ? -1 : 1));
  return ["zh-cn", ...rest];
}

const SCANNED_LOCALES = scanLocales();

/**
 * 合法 locale 正则片段（rewrites / redirects 共用，来自上方目录扫描，禁止手改）。
 * 长码在前（zh-yue-cn 先于 zh-cn），避免交替分支前缀抢占。
 */
const LANG = [...SCANNED_LOCALES]
  .sort((a, b) => b.length - a.length || (a < b ? -1 : 1))
  .join("|");

const nextConfig: NextConfig = {
  // 不暴露 X-Powered-By: Next.js（减少指纹信息）
  poweredByHeader: false,

  // 排障 sourcemap：默认不产出；PRIVATE_SOURCEMAPS=1 时生成，仅可私有上传，禁止公开发布 .map
  productionBrowserSourceMaps: process.env.PRIVATE_SOURCEMAPS === "1",

  // 关闭 next dev 检测到 AI 编程代理时自动生成 AGENTS.md / CLAUDE.md（避免工作区冒出未跟踪文件）
  agentRules: false,

  // Docker 镜像构建时输出精简的独立服务端（node server.js）；本地 pnpm start 不受影响
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,

  // dev 服务器跨源白名单（仅 development 生效）：
  // Next 16 默认只允许 localhost 访问 HMR websocket 与跨源资源，
  // 用回环 IP / 局域网 IP / 域名访问时客户端运行时会被阻塞 → 页面停留在 SSR 初始态（白屏无文字）。
  // 本机网卡地址在运行时枚举（IPv4 + IPv6），不把开发机内网拓扑写死进仓库；
  // 隧道域名 / 额外来源用 DEV_ALLOWED_ORIGINS 追加（逗号分隔）。
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    ...localInterfaceHosts(),
    ...tailscaleHosts(),
    ...(process.env.DEV_ALLOWED_ORIGINS?.split(",")
      .map((s) => s.trim())
      .filter(Boolean) ?? []),
  ],

  // 浏览器统一请求同源 /api/*，由 Next.js 转发到后端：
  // 登录 Cookie 为第一方 Cookie（SameSite=Strict 生效），无需开放 CORS
  //
  // 多语言路由（i18n URL 规范 §1）：所有浏览器 URL 必须带 /{locale}/ 前缀，
  // 但页面源文件仍按业务域组织在 app/admin、app/auth、app/setting（不在 [locale] 下）。
  // 这里用 rewrite 把带 locale 前缀的 URL 内部映射到实际页面路由，浏览器 URL 保持带前缀。
  // :lang 仅匹配白名单内的合法 locale，非法 locale 不被 rewrite、由 proxy 接管做防护重定向。
  async rewrites() {
    return [
      // 后台多语言路由：/zh-cn/admin/** → 内部渲染 /admin/**
      { source: `/:lang(${LANG})/admin/:path*`, destination: "/admin/:path*" },
      // 用户端认证页多语言路由：/zh-cn/auth/** → /auth/**
      { source: `/:lang(${LANG})/auth/:path*`, destination: "/auth/:path*" },
      // /setting 个人设置页多语言路由
      { source: `/:lang(${LANG})/setting/:path*`, destination: "/setting/:path*" },
      // 统一登录入口多语言路由：/zh-cn/login → /login
      { source: `/:lang(${LANG})/login`, destination: "/login" },
      // 忘记密码页多语言路由：/zh-cn/forgot-password → /forgot-password
      { source: `/:lang(${LANG})/forgot-password`, destination: "/forgot-password" },
      { source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` },
      { source: "/uploads/:path*", destination: `${BACKEND_URL}/uploads/:path*` },
    ];
  },

  // 旧审核页书签兜底：三类审核已合并至统一审核中心 /{locale}/admin/review?tab=
  // 旧登录页书签兜底：两套登录页已合并为统一 /login
  // proxy 会先把裸路径补上 locale 前缀，再匹配以下带 :lang 的 source。
  async redirects() {
    return [
      { source: `/:lang(${LANG})/admin/registrations`, destination: "/:lang/admin/review?tab=registrations", permanent: false },
      { source: `/:lang(${LANG})/admin/bugs`, destination: "/:lang/admin/review?tab=bugs", permanent: false },
      { source: `/:lang(${LANG})/admin/password-resets`, destination: "/:lang/admin/review?tab=resets", permanent: false },
      // 旧 /admin/login、/auth/login → 统一 /login（permanent=false 临时重定向，便于后续清理）
      { source: `/:lang(${LANG})/admin/login`, destination: "/:lang/login", permanent: false },
      { source: `/:lang(${LANG})/auth/login`, destination: "/:lang/login", permanent: false },
    ];
  },

  // 图片优化配置
  images: {
    // 外链一律不代理（审计项 P2-06）：需要外部图片时先下载到 /api/media 再同源引用
    remotePatterns: [],
    // 允许的图片质量
    qualities: [50, 75, 100],
  },

  // 自定义响应头：安全头
  // 注意：Alt-Svc (HTTP/3) 头不应由 Next.js 应用设置，
  // 应由前端 CDN/Nginx/Caddy 反向代理层在 443 端口上添加。
  // 在 Next.js 层设置 h3=":443" 会导致非 443 端口环境下的远程设备
  // 浏览器尝试通过 443 端口 HTTP/3 加载资源→失败→页面空白。
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          // 安全头
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            // 禁止被任何页面嵌入（防点击劫持），与 CSP frame-ancestors 'none' 一致
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), payment=(), usb=()",
          },
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin",
          },
        ],
      },
      // public/ 下的静态文件 Next 默认下发 max-age=0，Fastly 每次都回源。
      // 文件名不含哈希，未带版本号的请求只给短缓存 + stale-while-revalidate（边缘大多命中，发版后很快更新）
      {
        source: "/pdf/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600, stale-while-revalidate=86400" }],
      },
      // 带 ?v=<pdf.js 版本> 的 Worker（PdfPreview）：内容随版本固定，可长期缓存（同 key 时后者覆盖前者）
      {
        source: "/pdf/:path*",
        has: [{ type: "query", key: "v" }],
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/favicon.ico",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
    ];
  },

  // Turbopack 配置（顶层，Next.js 16 不再需要 experimental）
  turbopack: {
    // 根目录别名已在 tsconfig.json 中配置
    // 图标矢量化（规范 §3 / icon-vectorization-exec.md 2.5 方案 A）：
    // 全部 .svg 经 @svgr/webpack 编译为内联 React 组件（支持 currentColor 主题继承）。
    // 禁止改用 webpack() 写法——Next.js 16 dev/build 默认 Turbopack，webpack() 不生效。
    // 必须保留 viewBox：SVGO preset-default 默认 removeViewBox，
    // 删掉后 className 改尺寸（如 h-4 w-4）只会裁切图形而不缩放。
    rules: {
      "*.svg": {
        loaders: [
          {
            loader: "@svgr/webpack",
            options: {
              svgoConfig: {
                plugins: [
                  {
                    name: "preset-default",
                    params: { overrides: { removeViewBox: false } },
                  },
                ],
              },
            },
          },
        ],
        as: "*.js",
      },
    },
  },
};

export default nextConfig;
