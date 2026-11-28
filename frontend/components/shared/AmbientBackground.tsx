/**
 * AmbientBackground - 全站环境光层
 *
 * 纯装饰：三团低饱和光斑 + 极淡网格，用来托住玻璃面板，
 * 不承载任何信息，也不拦截指针事件。颜色全部来自 globals.css 的
 * --ambient-* token，亮色/暗色各一套；系统开启「减少动态效果」时静止。
 */
export function AmbientBackground() {
  return (
    <div className="site-ambient" aria-hidden="true">
      <span className="site-ambient__blob site-ambient__blob--a" />
      <span className="site-ambient__blob site-ambient__blob--b" />
      <span className="site-ambient__blob site-ambient__blob--c" />
      <span className="site-ambient__grid" />
    </div>
  );
}
