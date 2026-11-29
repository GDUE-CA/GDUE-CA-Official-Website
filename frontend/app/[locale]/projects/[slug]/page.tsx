import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ArrowLeft from "@/assets/icons/navigation/arrow-left.svg";
import Github from "@/assets/icons/brand/github.svg";
import ExternalLink from "@/assets/icons/navigation/external-link.svg";
import { getDictionary } from "@/i18n/dictionary";
import { OptimizedImg } from "@/components/shared/OptimizedImg";
import { getPublicProject } from "@/lib/api/projects";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MarkdownRenderer } from "@/components/blog/MarkdownRenderer";

/**
 * 项目详情页 - 数据源：项目展示 CMS（/api/projects/{slug}，仅已发布），ISR 60s；
 * 项目不存在/未发布或后端暂时不可用时统一 404（下次 revalidate 自动恢复）。
 */
export const revalidate = 60;

/** 生成 metadata（lang=locale 由后端自动翻译标题/短描述） */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { slug, locale } = await params;
  const project = await getPublicProject(slug, locale).catch(() => null);
  if (!project) return {};
  return {
    title: project.title,
    description: project.description,
  };
}

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { slug, locale } = await params;
  const dict = await getDictionary(locale);
  const project = await getPublicProject(slug, locale).catch(() => null);

  if (!project) notFound();

  return (
    <div className="page-shell-md page-section">
      <header className="glass-panel relative mb-6 overflow-hidden p-5 md:p-8">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-signal/60 via-accent-2/50 to-transparent"
        />
        {/* 返回链接 */}
        <Link
          href={`/${locale}/projects`}
          className="mb-5 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {dict.projects.title}
        </Link>

        {/* 项目标题区 */}
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
            PROJECT / {project.year}
          </p>
          <h1 className="mt-3 text-3xl font-bold leading-[1.1] tracking-[-0.03em] md:text-5xl">
            {project.title}
          </h1>
          <p className="mb-4 mt-4 max-w-2xl text-base text-muted-foreground md:text-lg">{project.description}</p>
          <div className="mb-4 flex flex-wrap gap-2">
            {project.tech_stack.map((tech) => (
              <Badge key={tech} variant="accent">{tech}</Badge>
            ))}
          </div>
          <div className="flex flex-wrap gap-3">
            {project.github_url && (
              <Button asChild variant="outline" size="sm" className="gap-2">
                <a href={project.github_url} target="_blank" rel="noopener noreferrer">
                  <Github className="h-4 w-4" />
                  {dict.common.viewGithub}
                </a>
              </Button>
            )}
            {project.demo_url && (
              <Button asChild size="sm" className="gap-2">
                <a href={project.demo_url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4" />
                  {dict.common.viewDemo}
                </a>
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* 截图画廊 */}
      {project.screenshots.length > 0 && (
        <div className="mb-8">
          <h2 className="text-xl font-semibold mb-4">{dict.projects.detail.screenshots}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {project.screenshots.map((screenshot, i) => (
              <div
                key={i}
                className="relative aspect-video rounded-lg overflow-hidden border border-border bg-muted"
              >
                <OptimizedImg
                  src={screenshot}
                  alt={`${project.title} screenshot ${i + 1}`}
                  sizes="(max-width: 768px) 100vw, 50vw"
                  className="object-cover"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 项目详情与成员信息 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Markdown 内容 */}
        <div className="lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{dict.projects.detail.description}</CardTitle>
            </CardHeader>
            <CardContent>
              <MarkdownRenderer content={project.content_md ?? ""} />
            </CardContent>
          </Card>
        </div>

        {/* 侧边栏信息 */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{dict.common.techStack}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-2">
                {project.tech_stack.map((tech) => (
                  <Badge key={tech} variant="secondary">{tech}</Badge>
                ))}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{dict.common.members}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">{project.leader}</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
