"use client";

/**
 * OptimizedImg - 站点内图片的统一入口
 *
 * 为什么需要它：
 * - 高 DPI / 高分辨率屏（4K、5K、8K）需要按 DPR 取更清晰的一档，流水线裸 <img> 只会把同一张图放大；
 * - 低端设备又白下载这个尺寸，流量与解码都亏。
 * 因此同源路径（/uploads/**、/pets/** 等）走 next/image：由 /_next/image 按 deviceSizes
 * 与 sizes 生成多档 WebP/AVIF，高 DPI 自动取 2x/3x，低端取小档。
 *
 * 边界：
 * - 外链图片不进 next/image：next.config.ts 的 remotePatterns 为空（审计项 P2-06 要求外链先落 /api/media），
 *   传外链会直接报错，所以退化成原生 img 并补上 decoding / loading / fetchPriority。
 * - SVG 不走优化器（image/svg 默认不被允许，且矢量化会失真）。
 */
import Image from "next/image";
import type { CSSProperties } from "react";

type OptimizedImgProps = {
  src: string;
  alt?: string;
  /** 与布局尺寸一致的 sizes，用于让优化器挑档；容器铺满时用 100vw */
  sizes?: string;
  /** 首屏关键图（Hero 背景、首屏 logo）传 true：优先加载并提升抓取优先级 */
  priority?: boolean;
  className?: string;
  style?: CSSProperties;
  /** 装饰性图片保持 true，让读屏跳过 */
  decorative?: boolean;
};

/** 同源 + 非 SVG 才允许交给 next/image 处理 */
function canOptimize(src: string): boolean {
  return src.startsWith("/") && !/\.svg(\?|#|$)/i.test(src);
}

export function OptimizedImg({
  src,
  alt = "",
  sizes = "100vw",
  priority = false,
  className,
  style,
  decorative = false,
}: OptimizedImgProps) {
  if (canOptimize(src)) {
    return (
      <Image
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        priority={priority}
        className={className}
        style={style}
        aria-hidden={decorative || undefined}
      />
    );
  }

  return (
    // 外链 / SVG：保持原生 img，补齐异步解码与加载策略
    <img
      src={src}
      alt={alt}
      className={className}
      style={style}
      decoding="async"
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      aria-hidden={decorative || undefined}
    />
  );
}
