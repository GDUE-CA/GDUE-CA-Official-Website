import type { ComponentType, SVGProps } from "react";
import { getDictionary } from "@/i18n/dictionary";
import { PageHeader } from "@/components/shared/PageHeader";
import { DirectionalTransition } from "@/components/shared/DirectionalTransition";
import { SectionHeading } from "@/components/shared/SectionHeading";
import { ClubIntroCms } from "@/components/about/ClubIntroCms";
import { MembersSection } from "@/components/about/MembersSection";
import { ScrollToHash } from "@/components/shared/ScrollToHash";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { fetchSiteConfig, EMPTY_SITE_CONFIG } from "@/lib/api/site";
import { pickI18n } from "@/lib/i18n-text";
import CalendarCheck from "@/assets/icons/status/calendar-check.svg";
import Briefcase from "@/assets/icons/status/briefcase.svg";
import Handshake from "@/assets/icons/status/handshake.svg";
import Megaphone from "@/assets/icons/status/megaphone.svg";
import Wallet from "@/assets/icons/status/wallet.svg";
import Wrench from "@/assets/icons/action/wrench.svg";
import GraduationCap from "@/assets/icons/status/graduation-cap.svg";
import Mail from "@/assets/icons/status/mail.svg";
import Github from "@/assets/icons/brand/github.svg";
import MessageCircle from "@/assets/icons/status/message-circle.svg";
import Smartphone from "@/assets/icons/status/smartphone.svg";
import MapPin from "@/assets/icons/status/map-pin.svg";
import ShieldCheck from "@/assets/icons/status/shield-check.svg";

/** 部门图标映射：只把后台配置的 icon key 映射到本地图标，不承载文案。 */
const deptIconMap: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  "calendar-check": CalendarCheck,
  briefcase: Briefcase,
  handshake: Handshake,
  megaphone: Megaphone,
  wallet: Wallet,
  wrench: Wrench,
};

const deptColors = [
  "bg-sky-500/10 text-sky-600 dark:text-sky-300",
  "bg-blue-500/10 text-blue-600 dark:text-blue-300",
  "bg-cyan-500/10 text-cyan-600 dark:text-cyan-300",
  "bg-teal-500/10 text-teal-600 dark:text-teal-300",
  "bg-slate-500/10 text-slate-600 dark:text-slate-300",
  "bg-sky-600/10 text-sky-700 dark:text-sky-300",
];

/**
 * 社团介绍页 - 历史时间线、组织架构、指导老师、社团荣誉、联系方式
 * 所有可运营文案（时间、人物、荣誉、邮箱 / 地址 / 社交链接）均来自后端 site_config。
 */
export default async function AboutPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const dict = await getDictionary(locale);
  const site = await fetchSiteConfig().catch(() => EMPTY_SITE_CONFIG);
  const about = site.about;
  const pick = (obj: Record<string, string> | undefined) => pickI18n(obj, locale);

  // 联系方式唯一来源：site_config.footer。页脚、关于页、JSON-LD 共用同一份数据，
  // 管理员改一次邮箱/GitHub/地址，三处同步变化。
  const contactCards: Array<{
    icon: ComponentType<SVGProps<SVGSVGElement>>;
    label: string;
    value: string;
    href?: string;
    wide?: boolean;
  }> = [];
  if (site.footer.email) {
    contactCards.push({
      icon: Mail,
      label: dict.contact.email,
      value: site.footer.email,
      href: `mailto:${site.footer.email}`,
    });
  }
  if (site.footer.github.url) {
    contactCards.push({
      icon: Github,
      label: dict.contact.github,
      value: site.footer.github.label || site.footer.github.url,
      href: site.footer.github.url,
    });
  }
  if (site.footer.qq.label) {
    contactCards.push({
      icon: MessageCircle,
      label: dict.contact.qq,
      value: site.footer.qq.label,
      href: site.footer.qq.url || undefined,
    });
  }
  if (site.footer.wechat.label) {
    contactCards.push({
      icon: Smartphone,
      label: dict.contact.wechat,
      value: site.footer.wechat.label,
      href: site.footer.wechat.url || undefined,
    });
  }
  if (pick(site.footer.address)) {
    contactCards.push({
      icon: MapPin,
      label: dict.contact.location,
      value: pick(site.footer.address),
      wide: true,
    });
  }

  return (
    <DirectionalTransition>
      <ScrollToHash />
      <PageHeader title={dict.about.title} subtitle={dict.about.subtitle} />

      <div className="page-shell page-section">
        {/* 社团介绍（CMS club_intro，未配置时不渲染） */}
        <ClubIntroCms />

        {/* 历史时间线 */}
        {about.timeline.length > 0 && (
          <section className="mb-14">
            <SectionHeading title={dict.about.timeline.title} subtitle={dict.about.timeline.subtitle} />
            <div className="relative mx-auto max-w-3xl">
              <div className="absolute bottom-0 left-4 top-0 w-px -translate-x-1/2 bg-gradient-to-b from-sky-400/60 via-sky-500/40 to-transparent md:left-1/2" />
              <div className="space-y-6">
                {about.timeline.map((item, i) => (
                  <div
                    key={`${item.year}-${i}`}
                    className={`relative flex items-center gap-6 ${
                      i % 2 === 0 ? "md:flex-row" : "md:flex-row-reverse"
                    }`}
                  >
                    <div className="absolute left-4 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-sky-400 to-sky-600 ring-4 ring-background md:left-1/2" />
                    <div className={`ml-12 md:ml-0 md:w-1/2 ${i % 2 === 0 ? "md:pr-12 md:text-right" : "md:pl-12"}`}>
                      <Badge variant="accent" className="mb-2">{item.year}</Badge>
                      <p className="text-sm leading-relaxed text-foreground">{pick(item.text)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* 组织架构 */}
        {about.departments.length > 0 && (
          <section className="mb-14">
            <SectionHeading title={dict.about.structure.title} subtitle={dict.about.structure.subtitle} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {about.departments.map((dept, i) => {
                const Icon = deptIconMap[dept.icon] ?? Briefcase;
                return (
                  <Card key={`${dept.icon}-${i}`} className="card-interactive text-center">
                    <CardHeader>
                      <div className={`mx-auto mb-2 inline-flex h-11 w-11 items-center justify-center rounded-2xl ${deptColors[i % deptColors.length]}`}>
                        <Icon className="h-5 w-5" />
                      </div>
                      <CardTitle className="text-base">{pick(dept.name)}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">{pick(dept.description)}</p>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </section>
        )}

        {/* 指导老师 */}
        {about.teachers.length > 0 && (
          <section className="mb-14">
            <SectionHeading title={dict.about.teachers.title} subtitle={dict.about.teachers.subtitle} />
            <div className="mx-auto grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
              {about.teachers.map((teacher, i) => (
                <Card key={i} className="card-interactive flex items-center gap-4 p-5">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500/12 to-sky-700/12 text-sky-600 dark:text-sky-300">
                    <GraduationCap className="h-7 w-7" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold">{pick(teacher.name)}</h3>
                    <p className="text-sm text-muted-foreground">{pick(teacher.title)}</p>
                  </div>
                </Card>
              ))}
            </div>
          </section>
        )}

        {/* 社团荣誉 */}
        {about.honors.length > 0 && (
          <section className="mb-14">
            <SectionHeading
              title={pick(about.honors_title) || dict.about.honors?.title || dict.about.title}
              subtitle={pick(about.honors_subtitle) || dict.about.subtitle}
            />
            <div className="mx-auto grid max-w-4xl grid-cols-1 gap-3 md:grid-cols-2">
              {about.honors.map((honor, i) => (
                <div
                  key={i}
                  className="glass-soft flex items-start gap-3 rounded-2xl border border-white/40 p-4 dark:border-white/8"
                >
                  <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-400/12 text-amber-600 dark:text-amber-300">
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <p className="text-sm leading-relaxed text-foreground">{pick(honor.text)}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 联系我们：全部由 site_config.footer 派生，不再单独维护 about.contacts */}
        {contactCards.length > 0 && (
          <section id="contact" className="scroll-mt-20">
            <SectionHeading title={dict.contact.title} subtitle={dict.contact.subtitle} />
            <div className="mx-auto grid max-w-4xl grid-cols-1 gap-4 sm:grid-cols-2">
              {contactCards.map((card, i) => {
                const Icon = card.icon;
                const body = (
                  <Card className="card-interactive h-full cursor-pointer">
                    <CardContent className="flex items-center gap-4 p-5">
                      <div className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${deptColors[i % deptColors.length]}`}>
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="mb-0.5 text-sm text-muted-foreground">{card.label}</p>
                        <p className="break-words font-medium leading-relaxed">{card.value}</p>
                      </div>
                    </CardContent>
                  </Card>
                );
                const itemClass = card.wide ? "block sm:col-span-2" : "block";
                if (!card.href) return <div key={card.label} className={itemClass}>{body}</div>;
                return (
                  <a
                    key={card.label}
                    href={card.href}
                    target={card.href.startsWith("http") ? "_blank" : undefined}
                    rel={card.href.startsWith("http") ? "noopener noreferrer" : undefined}
                    className={itemClass}
                  >
                    {body}
                  </a>
                );
              })}
            </div>
          </section>
        )}

        {/* 社团成员（CMS 现任/往届，无数据时不渲染） */}
        <MembersSection />
      </div>
    </DirectionalTransition>
  );
}
