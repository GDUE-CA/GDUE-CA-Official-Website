"use client";

/**
 * Footer - 页脚（SiteConfig 驱动，紧凑版）
 *
 * - 邮箱 / GitHub / 地址 / 版权全部来自后台「站点内容」，不再硬编码
 * - 桌面三栏，手机品牌通栏 + 链接两列 + 联系方式通栏
 * - 压低纵向节奏：区块间距 24 / 28px，链接 36px 触摸高度，底部法务与版权同一行
 */
import Link from "next/link";
import Github from "@/assets/icons/brand/github.svg";
import Mail from "@/assets/icons/status/mail.svg";
import MapPin from "@/assets/icons/status/map-pin.svg";
import { useI18n } from "@/i18n/provider";
import { BrandMark } from "@/components/shared/BrandMark";
import { useSiteConfig } from "@/components/shared/SiteConfigProvider";
import { pickI18n } from "@/lib/i18n-text";
import { APP_VERSION } from "@/lib/version";

const footerLinks = [
  { key: "nav.about", href: "/about" },
  { key: "nav.projects", href: "/projects" },
  { key: "nav.events", href: "/events" },
  { key: "nav.blog", href: "/blog" },
  { key: "nav.friends", href: "/friends" },
  { key: "nav.join", href: "/join" },
] as const;

const legalLinks = [
  { key: "footer.terms", href: "/terms" },
  { key: "footer.privacy", href: "/privacy" },
  { key: "footer.disclaimer", href: "/disclaimer" },
] as const;

const linkClass =
  "text-[13px] text-muted-foreground transition-colors hover:text-foreground max-md:flex max-md:min-h-9 max-md:items-center";

export function Footer() {
  const { locale, t } = useI18n();
  const { brand, footer } = useSiteConfig();

  function localePath(href: string) {
    return `/${locale}${href}`;
  }

  const address = pickI18n(footer.address, locale);
  const description = pickI18n(footer.description, locale);
  const copyright = pickI18n(footer.copyright, locale);
  const note = pickI18n(footer.note, locale);

  return (
    <footer className="ui-select-none relative mt-8 pb-[env(safe-area-inset-bottom)]">
      <div className="page-shell pb-5">
        <div className="glass-panel relative overflow-hidden rounded-[26px] px-5 py-5 md:px-7 md:py-6">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 -top-24 h-52 w-52 rounded-full bg-sky-400/20 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 left-1/4 h-48 w-48 rounded-full bg-accent-2/12 blur-3xl"
          />

          <div className="relative grid gap-x-8 gap-y-6 md:grid-cols-[1.35fr_0.85fr_1fr]">
            <div className="flex flex-col gap-2.5">
              <BrandMark />
              <p className="max-w-md text-[13px] leading-relaxed text-muted-foreground">
                {description || pickI18n(brand.tagline, locale)}
              </p>
            </div>

            <nav aria-labelledby="footer-links-title" className="flex flex-col gap-1.5">
              <h2 id="footer-links-title" className="text-[12px] font-semibold tracking-[0.02em]">
                {t("footer.quickLinks")}
              </h2>
              <ul className="grid grid-cols-2 gap-x-5 md:grid-cols-1">
                {footerLinks.map((item) => (
                  <li key={item.key}>
                    <Link href={localePath(item.href)} className={linkClass}>
                      {t(item.key)}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="flex min-w-0 flex-col gap-1.5">
              <h2 className="text-[12px] font-semibold tracking-[0.02em]">{t("footer.connect")}</h2>
              {footer.email && (
                <a
                  href={`mailto:${footer.email}`}
                  className={`${linkClass} inline-flex items-start gap-2 break-all`}
                >
                  <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {footer.email}
                </a>
              )}
              {footer.github.url && (
                <a
                  href={footer.github.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${linkClass} inline-flex items-start gap-2 break-all`}
                >
                  <Github className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {footer.github.label || footer.github.url}
                </a>
              )}
              {address && (
                <span className="inline-flex items-start gap-2 text-[13px] leading-relaxed text-muted-foreground">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {address}
                </span>
              )}
            </div>
          </div>

          <div className="relative mt-5 flex flex-col gap-2 border-t border-border/50 pt-3.5 text-[11px] text-muted-foreground md:flex-row md:items-center md:justify-between">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{copyright}</span>
              {note && <span className="hidden sm:inline text-muted-foreground/60">{note}</span>}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {legalLinks.map((item) => (
                <Link
                  key={item.key}
                  href={localePath(item.href)}
                  className="transition-colors hover:text-foreground"
                >
                  {t(item.key)}
                </Link>
              ))}
              <span className="font-mono text-muted-foreground/60">{APP_VERSION}</span>
            </div>
          </div>

          {footer.icp && (
            <p className="relative mt-2 border-t border-border/40 pt-2 text-center text-[11px] leading-relaxed text-muted-foreground/75">
              {footer.icp}
            </p>
          )}
        </div>
      </div>
    </footer>
  );
}
