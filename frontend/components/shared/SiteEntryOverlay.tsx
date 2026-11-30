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
 *     0.11s logo / 0.32s eyebrow / 0.52s 站名 / 0.76s 时间问候
 *     1.00s 进度线展开 → 1.08s 进度推进（3.38s 满格）
 *     1.20s 内容全部登场 → 停留到 3.80s（完整可见约 2.6 秒）
 *     3.80s 起散场 → 4.42s 淡完 → 4.48s 卸载
 * - 散场不只看时间：至少看够 2.6 秒之后，还要等首屏 load 与字体就绪，
 *   最多延到 5.2s。遮罩播放的这段时间正好用来把首页资源拉完，
 *   散场时不会先露出空标题区/空图位。
 * - 点击遮罩或按 Esc/Enter/空格可立即散场，不用等到看够时长。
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
  const [out, setOut] = useState(false);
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

    // 内容 1.2s 全部登场，再停留 2.6s，完整可见约 2.6 秒
    const MIN_VISIBLE = 1200 + 2600;
    // 首屏迟迟不就绪（外链卡住、弱网）时也不让遮罩久留，5.2s 硬散场
    const HARD_MAX = 5200;

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      setOut(true);
    };

    const start = performance.now();
    const enoughTime = new Promise<void>((resolve) => {
      window.setTimeout(resolve, Math.max(0, MIN_VISIBLE - (performance.now() - start)));
    });

    // 首屏就绪 = 静态资源（含 hero 的 priority 图）load 完 + 字体就绪。
    // 遮罩播放的这段时间正好拿来等这些，散场时不会先露出半张空页面。
    // 图片解码失败不应阻塞进站，所以只看 load/fonts，不做逐图 decode 判定。
    const pageReady: Promise<unknown> =
      document.readyState === "complete"
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            window.addEventListener("load", () => resolve(), { once: true });
          });
    const fontsReady: Promise<unknown> = document.fonts?.ready ?? Promise.resolve();

    void Promise.all([enoughTime, pageReady, fontsReady]).then(close);
    const hard = window.setTimeout(close, HARD_MAX);

    return () => {
      window.clearTimeout(hard);
      closed = true;
    };
  }, []);

  // 用户主动跳过：点一下遮罩，或按 Esc/Enter/空格，立刻进入散场
  useEffect(() => {
    if (!mounted || out) return;
    const skip = () => setOut(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setOut(true);
      }
    };
    window.addEventListener("pointerdown", skip, { once: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", onKey);
    };
  }, [mounted, out]);

  // 620ms 的散场动画留 60ms 余量后卸载
  useEffect(() => {
    if (!out) return;
    const timer = window.setTimeout(() => setMounted(false), 680);
    return () => window.clearTimeout(timer);
  }, [out]);

  if (!mounted) return null;

  return (
    <div className={out ? "site-entry site-entry--out ui-select-none" : "site-entry ui-select-none"} aria-hidden="true">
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
