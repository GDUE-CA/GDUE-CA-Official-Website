/**
 * 审核中心 - Bug 反馈 Tab
 * 迁移自原 /admin/bugs 页：description/extra 按后台显示语言自动翻译（可查看原文）
 */
"use client";

import { useEffect, useState } from "react";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import Check from "@/assets/icons/action/check.svg";
import RotateCcw from "@/assets/icons/action/rotate-ccw.svg";
import Languages from "@/assets/icons/navigation/languages.svg";
import CheckCheck from "@/assets/icons/action/check-check.svg";
import Square from "@/assets/icons/action/square.svg";
import SquareCheck from "@/assets/icons/action/square-check.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { listBugReports, setBugResolved, batchUpdateBugs } from "@/lib/api/bugReport";
import { batchTranslate } from "@/lib/api/translations";
import { AdminListCard } from "../shared/AdminListCard";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/notice";
import { StatusBadge } from "./StatusBadge";
import { BatchBar } from "./BatchBar";
import { ConfirmDialog } from "@/components/admin/shared/ConfirmDialog";
import { useBatchSelection } from "./useBatchSelection";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import type { BugReport, TranslationResult } from "@/types/api";

export function BugsTab() {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<BugReport[]>([]);
  // P0-2：?status=open|resolved 与筛选保持同步，刷新/分享链接都能落在同一屏
  const query = useListQuery(["status"] as const);
  const resolvedFilter = query.values.status;
  const setResolvedFilter = (v: string) => query.setValue("status", v);
  const [loading, setLoading] = useState(true);
  // 自动翻译：key = b{id}.{field}
  const [trans, setTrans] = useState<Record<string, TranslationResult>>({});
  const { selected, toggle: toggleSelect, toggleAll, clear, allSelected, setSelected } =
    useBatchSelection(items);
  const [batchLoading, setBatchLoading] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const params: { resolved?: boolean } = {};
      if (resolvedFilter === "open") params.resolved = false;
      else if (resolvedFilter === "resolved") params.resolved = true;
      setItems(await listBugReports(params));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
    clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedFilter]);

  /** 列表变化或显示语言变化时，自动翻译非当前语言的 description/extra */
  useEffect(() => {
    if (items.length === 0) {
      setTrans({});
      return;
    }
    const batch = [];
    for (const b of items) {
      if (b.content_lang && b.content_lang !== locale) {
        if (b.description) batch.push({ key: `b${b.id}.description`, text: b.description.slice(0, 2000), source_lang: b.content_lang });
        if (b.extra) batch.push({ key: `b${b.id}.extra`, text: b.extra.slice(0, 2000), source_lang: b.content_lang });
      }
    }
    if (batch.length === 0) {
      setTrans({});
      return;
    }
    let cancelled = false;
    batchTranslate(batch, locale)
      .then((d) => { if (!cancelled) setTrans(d.translations); })
      .catch(() => { if (!cancelled) setTrans({}); });
    return () => { cancelled = true; };
  }, [items, locale]);

  /** 取翻译后字段（查看原文时回退原文） */
  function tv(b: BugReport, field: "description" | "extra"): string {
    const res = trans[`b${b.id}.${field}`];
    if (res?.translated) return res.text;
    return (b[field] as string) ?? "";
  }

  async function toggle(b: BugReport) {
    try {
      await setBugResolved(b.id, !b.resolved);
      await refresh();
    } catch (e) {
      notify({
        kind: "error",
        message: t("admin.notice.failed"),
        description: e instanceof Error ? e.message : undefined,
        timeout: 6000,
      });
    }
  }

  /** 批量标记：先弹组件化确认，再执行（替代原生 confirm） */
  const [pendingBatch, setPendingBatch] = useState<boolean | null>(null);

  async function batchAction(resolved: boolean) {
    setPendingBatch(null);
    if (selected.size === 0) return;
    const count = selected.size;
    setBatchLoading(true);
    try {
      await batchUpdateBugs([...selected], resolved);
      notify({
        kind: "success",
        message: t("admin.notice.batchDone").replace("{count}", String(count)),
      });
      setSelected(new Set());
      await refresh();
    } catch (e) {
      notify({
        kind: "error",
        message: t("admin.notice.failed"),
        description: e instanceof Error ? e.message : undefined,
        timeout: 6000,
      });
    } finally {
      setBatchLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={resolvedFilter}
          onChange={(e) => setResolvedFilter(e.target.value)}
        >
          <option value="">{t("admin.bugs.filterStatus")}</option>
          <option value="open">{t("admin.bugs.statuses.open")}</option>
          <option value="resolved">{t("admin.bugs.statuses.resolved")}</option>
        </select>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={toggleAll} disabled={items.length === 0}>
            {allSelected ? (
              <Square className="h-4 w-4 mr-1" />
            ) : (
              <SquareCheck className="h-4 w-4 mr-1" />
            )}
            {t("admin.bugs.selectAll")}
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-3" aria-hidden="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-2.5 rounded-xl border border-border bg-background p-4">
              <Skeleton className="h-4 w-2/5" />
              <Skeleton className="h-3 w-4/5" />
              <Skeleton className="h-3 w-3/5" />
              <Skeleton className="mt-1 h-8 w-32" rounded="full" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            {t("admin.bugs.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {items.map((b) => {
            const descTr = trans[`b${b.id}.description`]?.translated;
            const shown = tv(b, "description");
            return (
              <AdminListCard
                key={b.id}
                selected={selected.has(b.id)}
                selectionNode={
                  <button
                    type="button"
                    onClick={() => toggleSelect(b.id)}
                    className="mt-0.5 flex items-center justify-center shrink-0"
                    title={t("admin.bugs.selectRow")}
                  >
                    {selected.has(b.id) ? (
                      <SquareCheck className="h-4 w-4 text-primary" />
                    ) : (
                      <Square className="h-4 w-4 text-muted-foreground" />
                    )}
                  </button>
                }
                title={shown.slice(0, 80)}
                titleClassName="whitespace-pre-wrap"
                badge={
                  <StatusBadge tone={b.resolved ? "success" : "warning"}>
                    {b.resolved ? t("admin.bugs.statuses.resolved") : t("admin.bugs.statuses.open")}
                  </StatusBadge>
                }
                meta={
                  <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                    <code className="font-mono">{b.receipt_code}</code>
                    {descTr && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        onClick={() =>
                          setTrans((prev) => ({
                            ...prev,
                            [`b${b.id}.description`]: { ...prev[`b${b.id}.description`], translated: !prev[`b${b.id}.description`].translated },
                          }))
                        }
                      >
                        <Languages className="h-3 w-3 mr-1" />
                        {trans[`b${b.id}.description`].translated
                          ? t("admin.trans.showOriginal")
                          : t("admin.trans.hideOriginal")}
                      </Button>
                    )}
                  </div>
                }
                actions={
                  b.resolved ? (
                    <Button size="sm" variant="outline" onClick={() => toggle(b)}>
                      <RotateCcw className="h-4 w-4 mr-1" />
                      {t("admin.bugs.reopen")}
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => toggle(b)}>
                      <Check className="h-4 w-4 mr-1" />
                      {t("admin.bugs.markResolved")}
                    </Button>
                  )
                }
                footerClassName="border-t-0"
              >
                {shown.length > 80 && (
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap">{shown}</p>
                )}
                {b.extra && (
                  <p className="text-xs text-muted-foreground whitespace-pre-wrap pt-1 border-t border-border/60">
                    {tv(b, "extra")}
                  </p>
                )}
                <div className="flex flex-wrap gap-4 text-xs text-muted-foreground pt-2 border-t border-border">
                  {b.contact_email && <span>{t("admin.bugs.colContact")}: {b.contact_email}</span>}
                  {b.contact_phone && <span>{t("admin.bugs.colContact")}: {b.contact_phone}</span>}
                  <span>{t("admin.bugs.colCreatedAt")}: <FormattedUserActionTime utcIso={b.created_at} /></span>
                  <span className="font-mono">IP: {b.submit_ip ?? "-"}</span>
                </div>
              </AdminListCard>
            );
          })}
        </div>
      )}

      {/* 浮动批量操作栏：有选中项时显示在右下角 */}
      {selected.size > 0 && (
        <BatchBar
          countLabel={t("admin.bugs.selected").replace("{count}", String(selected.size))}
          loading={batchLoading}
          cancelLabel={t("common.cancel")}
          onCancel={() => setSelected(new Set())}
          actions={[
            {
              key: "resolve",
              label: t("admin.bugs.batchResolve"),
              icon: CheckCheck,
              variant: "default",
              onClick: () => setPendingBatch(true),
            },
            {
              key: "reopen",
              label: t("admin.bugs.batchReopen"),
              icon: RotateCcw,
              variant: "outline",
              onClick: () => setPendingBatch(false),
            },
          ]}
        />
      )}

      <ConfirmDialog
        open={pendingBatch !== null}
        onOpenChange={(o) => {
          if (!o) setPendingBatch(null);
        }}
        title={
          pendingBatch !== null
            ? t(
                pendingBatch
                  ? "admin.bugs.batchConfirmResolve"
                  : "admin.bugs.batchConfirmReopen"
              ).replace("{count}", String(selected.size))
            : ""
        }
        confirmLabel={
          pendingBatch ? t("admin.bugs.batchResolve") : t("admin.bugs.batchReopen")
        }
        onConfirm={() => {
          if (pendingBatch !== null) void batchAction(pendingBatch);
        }}
        busy={batchLoading}
      />
    </div>
  );
}
