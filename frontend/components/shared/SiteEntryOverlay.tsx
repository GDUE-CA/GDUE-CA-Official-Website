"use client";

/**
 * SiteEntryOverlay - 首次进站遮罩动画
 *
 * - 只在首次进入会话时播放：根 layout 的 beforeInteractive 脚本在首帧前
 *   读取 sessionStorage，若已播放过则给 <html> 加 data-entry="skip"，
 *   预渲染的遮罩直接隐藏，回访/刷新不会闪一下。
 * - 节奏参考 Kirameku 的 WelcomeScreen：不做"一次性淡入后干等"，
 *   而是 logo → eyebrow → 站名 → 时间问候 → 进度线依次登场，
 *   每一段都在推进，所以整段 3 秒看着不空。
 * - 时间轴（与 globals.css 的 animation-delay 一一对应，改一处要同步改另一处）：
 *     0.10s logo / 0.26s eyebrow / 0.44s 站名 / 0.66s 时间问候
 *     0.90s 进度线展开并跑到满 → 1.35s 开始散场 → 1.77s 淡完
 * - 全程压到 1.3s 左右：原来 3s 的全程会在首屏盖住页面，用户体感就是"刚进来卡住"，
 *   首访仪式感保留，但不再让遮罩挡住首屏交互。
 * - 视觉走 sky 主色：品牌方块、站点名、三色呼吸点。
 * - 动画由 CSS 完成，JS 仅负责最终卸载，脚本抛错也能自动散场。
 * - 系统开启「减少动态效果」时由 CSS 直接隐藏。
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { useSiteConfig } from "@/components/shared/SiteConfigProvider";
import { pickI18n } from "@/lib/i18n-text";

const SESSION_KEY = "gdueca-inbound-v1";

export function SiteEntryOverlay() {
  const { locale } = useI18n();
  const { brand } = useSiteConfig();
  const [mounted, setMounted] = useState(true);
  // 只在客户端算：服务端与浏览器的 ICU 文案不一定一致，硬算会触发 hydration 报错
  const [greeting, setGreeting] = useState<string | null>(null);
  const brandName = pickI18n(brand.name, locale) || brand.short_name || "GDUECA";

  useEffect(() => {
    try {
      setGreeting(
        new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(new Date()),
      );
    } catch {
      /* 极端环境不支持该 locale 的格式化时留空 */
    }
  }, [locale]);

  useEffect(() => {
    let skipped = false;
    try {
      skipped =
        document.documentElement.dataset.entry === "skip" ||
        window.sessionStorage.getItem(SESSION_KEY) === "1";
      if (!skipped) window.sessionStorage.setItem(SESSION_KEY, "1");
    } catch {
      /* 隐私模式下 sessionStorage 不可用时，本次仍然播放 */
    }

    if (skipped) {
      setMounted(false);
      return;
    }

    // 遮罩在 1350ms 开始淡出、1770ms 淡完；这里留到 1900ms 再卸载，
    // 一是避免提前截断退出动画，二是让这段时间继续兜住首屏加载
    const timer = window.setTimeout(() => setMounted(false), 1900);
    return () => window.clearTimeout(timer);
  }, []);

  if (!mounted) return null;

  return (
    <div className="site-entry" aria-hidden="true">
      <div className="site-entry__veil" />
      <div className="site-entry__content">
        <span className="site-entry__logo">{brand.logo_text || ">_"}</span>
        <p className="site-entry__eyebrow">GDUECA · INBOUND</p>
        <h1 className="site-entry__title text-gradient">{brandName}</h1>
        {/* 占位用不换行空格，避免时间文案晚到时把整块内容顶一下 */}
        <p className="site-entry__greeting">{greeting ?? "\u00A0"}</p>
        <div className="site-entry__track" />
        <span className="site-entry__dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
      </div>
    </div>
  );
}
