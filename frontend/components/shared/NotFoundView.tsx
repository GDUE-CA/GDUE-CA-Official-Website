/**
 * 404 页面主体（app/not-found.tsx 使用）
 *
 * 排版沿用 Next.js 内置 404：「404 │ 说明文字」横向两段式，只换掉它写死的配色与背景。
 * 内置页注入的是
 *   body{color:#000;background:#fff}
 *   @media (prefers-color-scheme: dark){body{color:#fff;background:#000}}
 * 它只认系统偏好、不认站内主题，所以浅色模式下会被刷成一片黑。
 * 这里改用站点 token：
 * - 背景不画（透明），让 body 的浅色雾面渐变 / 深色深海渐变透出来；
 * - 文字 --foreground（浅色深墨蓝、深色近白）；
 * - 分隔线 --foreground/30。
 *
 * 保持服务端组件（无 "use client"），HTML 在响应里直出，不依赖 JS 才能看到文字。
 */
export function NotFoundView({ title }: { title: string }) {
  return (
    // 用 div 而非 main：详情页 404 若落在外层 <main> 内渲染，避免出现嵌套 main
    <div className="ui-select-none flex min-h-screen items-center justify-center px-4 py-16 text-foreground">
      <div className="flex items-center">
        <h1 className="mr-[20px] inline-block border-r border-foreground/30 pr-[23px] align-top text-2xl font-medium leading-[49px]">
          404
        </h1>
        <h2 className="m-0 inline-block text-sm font-normal leading-[49px]">{title}</h2>
      </div>
    </div>
  );
}
