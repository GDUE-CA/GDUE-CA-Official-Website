"use client";

/**
 * ProjectList - 项目列表组件（含筛选功能）
 * 接收所有项目数据，客户端按技术栈和年份筛选
 */
import { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import Github from "@/assets/icons/brand/github.svg";
import ExternalLink from "@/assets/icons/navigation/external-link.svg";
import { useI18n } from "@/i18n/provider";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Project } from "@/types/api";

interface ProjectListProps {
  projects: Project[];
  techStacks: string[];
  years: number[];
}

export function ProjectList({ projects, techStacks, years }: ProjectListProps) {
  const { locale, t } = useI18n();
  const [selectedTech, setSelectedTech] = useState<string>("all");
  const [selectedYear, setSelectedYear] = useState<string>("all");

  const filtered = projects.filter((p) => {
    const techMatch = selectedTech === "all" || p.tech_stack.includes(selectedTech);
    const yearMatch = selectedYear === "all" || p.year.toString() === selectedYear;
    return techMatch && yearMatch;
  });

  return (
    <div>
      {/* 筛选栏 */}
      <div className="mb-8 flex flex-col gap-4 sm:flex-row">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setSelectedTech("all")}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
              selectedTech === "all"
                ? "border-transparent bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white shadow-[0_8px_18px_-12px_hsl(199_94%_48%_/_0.6)]"
                : "border-border/70 bg-card/55 text-muted-foreground hover:bg-card hover:text-foreground"
            }`}
          >
            {t("common.all")}
          </button>
          {techStacks.map((tech) => (
            <button
              key={tech}
              onClick={() => setSelectedTech(tech)}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors ${
                selectedTech === tech
                  ? "border-transparent bg-gradient-to-r from-sky-500 via-sky-600 to-sky-700 text-white shadow-[0_8px_18px_-12px_hsl(199_94%_48%_/_0.6)]"
                  : "border-border/70 bg-card/55 text-muted-foreground hover:bg-card hover:text-foreground"
              }`}
            >
              {tech}
            </button>
          ))}
        </div>
      </div>

      {/* 项目网格 */}
      {filtered.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">{t("projects.noResults")}</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
          {filtered.map((project, i) => (
            <motion.div
              key={project.slug}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: i * 0.05 }}
            >
              <Link href={`/${locale}/projects/${project.slug}`} className="block h-full">
                <Card className="card-interactive h-full cursor-pointer overflow-hidden">
                  <span
                    aria-hidden="true"
                    className="block h-1 w-full bg-gradient-to-r from-signal/60 via-accent-2/50 to-transparent"
                  />
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-lg font-semibold leading-tight tracking-[-0.01em]">{project.title}</h3>
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">{project.year}</span>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground line-clamp-3 mb-3">
                      {project.description}
                    </p>
                    <div className="flex flex-wrap gap-1.5 mb-3">
                      {project.tech_stack.map((tech) => (
                        <Badge key={tech} variant="accent">{tech}</Badge>
                      ))}
                    </div>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      {project.github_url && <Github className="h-3.5 w-3.5" />}
                      {project.demo_url && <ExternalLink className="h-3.5 w-3.5" />}
                      <span>{t("common.members")}: {project.leader}</span>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
