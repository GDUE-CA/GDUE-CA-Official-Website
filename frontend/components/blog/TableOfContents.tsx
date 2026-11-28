"use client";

/**
 * TableOfContents - 文章目录（右侧粘性侧栏，xl 断点以上展示）
 *
 * 参考上游博客的阅读体验思路后自行实现（未复制其源码）：
 * - 挂载后扫描正文 `.prose` 内的 h2 / h3，生成锚点目录（缺少 id 时补 `section-N`）
 * - IntersectionObserver 高亮当前章节；点击平滑滚动并更新 URL hash
 * - 标题少于 2 个时不渲染，避免短文章出现空目录
 * - 纯客户端、无第三方依赖；prefers-reduced-motion 下滚动退化为即时跳转
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/provider";

interface TocItem {
  id: string;
  text: string;
  level: 2 | 3;
}

const SCROLL_OFFSET = 80; // 与站内 sticky 导航高度对齐

export function TableOfContents() {
  const { t } = useI18n();
  const [items, setItems] = useState<TocItem[]>([]);
  const [activeId, setActiveId] = useState<string>("");

  // 1) 扫描正文标题并补锚点
  useEffect(() => {
    const article = document.querySelector("article .prose");
    if (!article) return;
    const headings = Array.from(
      article.querySelectorAll<HTMLHeadingElement>("h2, h3")
    );
    const next: TocItem[] = headings.map((node, index) => {
      if (!node.id) node.id = `section-${index + 1}`;
      return {
        id: node.id,
        text: node.textContent?.trim() || "",
        level: node.tagName === "H2" ? 2 : 3,
      };
    });
    setItems(next.filter((item) => item.text));
  }, []);

  // 2) 滚动高亮：视口顶部 20%~60% 区间内的标题视为「当前」
  useEffect(() => {
    if (items.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) setActiveId(visible[0].target.id);
      },
      { rootMargin: "-20% 0px -60% 0px", threshold: 0 }
    );
    for (const item of items) {
      const node = document.getElementById(item.id);
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, [items]);

  if (items.length < 2) return null;

  const handleJump = (event: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    event.preventDefault();
    const node = document.getElementById(id);
    if (!node) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const top = node.getBoundingClientRect().top + window.scrollY - SCROLL_OFFSET;
    window.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });
    // 不触发整页跳转，仅更新地址栏 hash（便于复制分享）
    window.history.replaceState(null, "", `#${id}`);
    setActiveId(id);
  };

  return (
    <>
      {/* 手机 / 平板：折叠目录，放在正文上方；复用同一份扫描结果 */}
      <details className="glass-soft mb-5 rounded-2xl px-4 py-3 xl:hidden">
        <summary className="cursor-pointer select-none font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {t("blog.tableOfContents")} · {items.length}
        </summary>
        <ul className="mt-3 flex flex-col gap-0.5 border-l border-border/60">
          {items.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                onClick={(event) => handleJump(event, item.id)}
                className={[
                  "block border-l-2 py-1.5 text-sm leading-snug transition-colors",
                  item.level === 3 ? "pl-5" : "pl-3",
                  item.id === activeId
                    ? "border-signal font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                ].join(" ")}
              >
                {item.text}
              </a>
            </li>
          ))}
        </ul>
      </details>

      <aside className="hidden xl:block" aria-label={t("blog.tableOfContents")}>
      <nav className="glass-soft sticky top-24 max-h-[calc(100vh-8rem)] overflow-y-auto rounded-2xl p-4">
        <p className="mb-3 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
          {t("blog.tableOfContents")}
        </p>
        <ul className="flex flex-col gap-0.5 border-l border-border/60">
          {items.map((item) => {
            const active = item.id === activeId;
            return (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  onClick={(event) => handleJump(event, item.id)}
                  aria-current={active ? "location" : undefined}
                  className={[
                    "block border-l-2 py-1.5 text-sm leading-snug transition-colors",
                    item.level === 3 ? "pl-6" : "pl-4",
                    active
                      ? "border-signal text-foreground font-medium"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  ].join(" ")}
                >
                  {item.text}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
    </>
  );
}
