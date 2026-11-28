import { getDictionary } from "@/i18n/dictionary";
import { PageHeader } from "@/components/shared/PageHeader";

/**
 * 免责声明页 - 学生社团非官方公益站点
 */
export default async function DisclaimerPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const dict = await getDictionary(locale);
  const page = dict.disclaimer;

  return (
    <>
      <PageHeader title={page.title} subtitle={page.subtitle} />

      <div className="page-shell page-section">
        <div className="prose-shell mx-auto max-w-3xl">
        <p className="text-sm text-muted-foreground mb-8">{page.updatedAt}</p>

        <div className="space-y-7">
          {page.items.map((item: { title: string; content: string }, i: number) => (
            <section key={i} className="border-b border-border/50 pb-7 last:border-0 last:pb-0">
              <h2 className="mb-2 text-xl font-semibold tracking-[-0.01em]">
                {i + 1}. {item.title}
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground md:text-[15px]">
                {item.content}
              </p>
            </section>
          ))}
        </div>
        </div>
      </div>
    </>
  );
}
