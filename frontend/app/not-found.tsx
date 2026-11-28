import { headers } from "next/headers";
import { NotFoundView } from "@/components/shared/NotFoundView";
import { getDictionaryByLocale } from "@/i18n/dictionary";
import { defaultLocale, isLocale } from "@/lib/i18n";

/**
 * 根级 404：未匹配任何路由的路径，以及各详情页 notFound()（公告 / 博客 / 活动 / 项目 / 动态）
 * 都会落到这里。
 *
 * 用 proxy 注入的 x-pathname 判断语言并取词条，让 404 的语言与地址栏一致，
 * 且整段 HTML 由服务端直接产出（不依赖 JS 才能看到文案）。
 */
export default async function RootNotFound() {
  const pathname = (await headers()).get("x-pathname") ?? "";
  const segment = pathname.split("/")[1]?.toLowerCase() ?? "";
  const locale = isLocale(segment) ? segment : defaultLocale;
  const dict = await getDictionaryByLocale(locale);

  return <NotFoundView title={dict.notFound.title} />;
}
