import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ArrowLeft from "@/assets/icons/navigation/arrow-left.svg";
import Calendar from "@/assets/icons/status/calendar.svg";
import User from "@/assets/icons/user/user.svg";
import { getDictionary } from "@/i18n/dictionary";
import { getPublicPost } from "@/lib/api/blog";
import { ApiError } from "@/lib/api/client";
import { Badge } from "@/components/ui/badge";
import { MarkdownRenderer } from "@/components/blog/MarkdownRenderer";
import { BlogMetricBar } from "@/components/blog/BlogMetricBar";
import { CommentsSection } from "@/components/blog/CommentsSection";
import { TableOfContents } from "@/components/blog/TableOfContents";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";

/**
 * 技术博客文章详情页 - 数据源：博客 CMS（/api/blog/{slug}）
 *
 * ISR 60s；动态渲染（服务端 fetch），非已发布文章一律 404。
 */
export const revalidate = 60;

/** 生成 metadata */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { slug, locale } = await params;
  try {
    // lang=locale：后端按显示语言自动翻译标题/摘要（正文 Markdown 不做机器翻译）
    const post = await getPublicPost(slug, locale);
    return {
      title: post.title,
      description: post.excerpt ?? undefined,
    };
  } catch {
    return {};
  }
}

export default async function BlogPostPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { slug, locale } = await params;
  const dict = await getDictionary(locale);

  let post;
  try {
    post = await getPublicPost(slug, locale);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  return (
    <div className="page-shell-lg page-section">
      <div className="grid gap-10 xl:grid-cols-[minmax(0,1fr)_14rem]">
        <article className="glass-panel mx-auto w-full max-w-3xl overflow-hidden px-5 py-8 md:px-10 md:py-12 xl:mx-0">
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-signal/60 via-accent-2/50 to-transparent"
          />
          {/* 返回链接 */}
          <Link
            href={`/${locale}/blog`}
            className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            {dict.blog.title}
          </Link>

          {/* 文章头部 */}
          <header className="mb-8 border-b border-border/50 pb-6">
            <h1 className="mb-4 text-3xl font-bold leading-[1.12] tracking-[-0.03em] md:text-5xl">
              {post.title}
            </h1>
            <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground mb-4">
              <span className="flex items-center gap-1.5">
                <Calendar className="h-4 w-4" />
                {/* 后端原始 UTC ISO，客户端按用户时区渲染 */}
                <FormattedUserActionTime
                  utcIso={post.published_at ?? post.created_at}
                />
              </span>
              <span className="flex items-center gap-1.5">
                <User className="h-4 w-4" />
                {post.author ?? "—"}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {post.tags.map((tag) => (
                <Badge key={tag.id} variant="accent">{tag.name}</Badge>
              ))}
            </div>
          </header>

          {/* 文章正文 */}
          <MarkdownRenderer content={post.content_md} />

          {/* 指标操作条（点赞 / 评论计数 / 分享 / 收藏） */}
          <BlogMetricBar
            slug={post.slug}
            initialLike={post.like_count}
            initialComment={post.comment_count}
            initialShare={post.share_count}
            initialFavourite={post.favourite_count}
          />

          {/* 评论区（客户端组件自行拉取 /api/blog/{id}/comments） */}
          <CommentsSection postId={post.id} />
        </article>
        {/* 文章目录：xl 以上粘性侧栏；标题不足 2 个时组件自行隐藏 */}
        <TableOfContents />
      </div>
    </div>
  );
}
