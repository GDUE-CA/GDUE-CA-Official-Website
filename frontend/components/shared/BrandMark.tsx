"use client";

import { useI18n } from "@/i18n/provider";
import { useSiteConfig } from "@/components/shared/SiteConfigProvider";
import { pickI18n } from "@/lib/i18n-text";
import { cn } from "@/lib/utils";

/**
 * BrandMark - 社团标识。
 * 品牌名、字标与 Logo 图片均来自 site_config，管理员可在后台更换；
 * 导航栏、页脚、移动端抽屉共用同一份配置。
 */
export function BrandMark({
  className,
  hideWordmarkOnMobile = false,
}: {
  className?: string;
  /** 小屏只显示图形标识（导航栏空间不足时） */
  hideWordmarkOnMobile?: boolean;
}) {
  const { locale } = useI18n();
  const { brand } = useSiteConfig();
  const label = brand.short_name || pickI18n(brand.name, locale) || "GDUECA";

  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span
        aria-hidden="true"
        className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[11px] bg-gradient-to-br from-sky-400 via-sky-500 to-sky-700 font-mono text-xs font-semibold text-white shadow-[0_8px_22px_-10px_hsl(199_94%_50%_/_0.55)]"
      >
        {brand.logo_url ? (
          // 管理员配置的 Logo：URL 由站点内容接口下发
          <img src={brand.logo_url} alt="" className="h-full w-full object-cover" />
        ) : (
          brand.logo_text || ">_"
        )}
        <span className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,hsl(0_0%_100%_/_0.35),transparent_45%)]" />
      </span>
      <span
        className={cn(
          "text-[15px] font-semibold tracking-tight text-foreground",
          hideWordmarkOnMobile && "hidden sm:inline"
        )}
      >
        {label}
      </span>
    </span>
  );
}
