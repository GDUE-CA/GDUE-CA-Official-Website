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
 *     0.12s logo / 0.36s eyebrow / 0.58s 站名 / 0.86s 时间问候
 *     1.16s 进度线展开 → 1.24s 进度跑满（2.24s 满格）
 *     2.24s–3.10s 满格停留 → 3.10s 开始散场 → 3.72s 淡完 → 3.80s 卸载
 * - 停留段是刻意留的：整组内容 1.32s 全部登场后不再立刻退场，让人看清站名
 *   和时间问候，散场前还有约 0.8 秒的满格 + 呼吸点，不显得空等。
 * - 点击遮罩或按 Esc/Enter/空格可跳过：加 .site-entry--fast 走 280ms 短淡出，
 *   320ms 后卸载，不愿意等的人不会被 3.8 秒挡住。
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
  const [fast, setFast] = useState(false);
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

    // 遮罩在 3100ms 开始淡出、3720ms 淡完；这里留到 3800ms 再卸载，
    // 一是避免提前截断退出动画，二是让这段时间继续兜住首屏加载
    const timer = window.setTimeout(() => setMounted(false), 3800);
    return () => window.clearTimeout(timer);
  }, []);

  // 用户主动跳过：点一下遮罩，或按 Esc/Enter/空格。
  // 只置 fast 标记让 CSS 走短淡出，真正的卸载交给下面的 effect，避免两处抢同一个定时器
  useEffect(() => {
    if (!mounted || fast) return;
    const skip = () => setFast(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setFast(true);
      }
    };
    window.addEventListener("pointerdown", skip, { once: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", onKey);
    };
  }, [mounted, fast]);

  // 280ms 的短淡出留 40ms 余量后卸载
  useEffect(() => {
    if (!fast) return;
    const timer = window.setTimeout(() => setMounted(false), 320);
    return () => window.clearTimeout(timer);
  }, [fast]);

  if (!mounted) return null;

  return (
    <div className={fast ? "site-entry site-entry--fast" : "site-entry"} aria-hidden="true">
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
