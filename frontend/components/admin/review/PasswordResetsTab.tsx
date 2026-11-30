/**
 * 审核中心 - 重置密码审核 Tab
 * 迁移自原 /admin/password-resets 页：忘记密码申请的处理与批量操作
 */
"use client";

import { useEffect, useState } from "react";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import Check from "@/assets/icons/action/check.svg";
import X from "@/assets/icons/action/x.svg";
import Mail from "@/assets/icons/status/mail.svg";
import CheckCheck from "@/assets/icons/action/check-check.svg";
import XCircle from "@/assets/icons/status/x-circle.svg";
import Square from "@/assets/icons/action/square.svg";
import SquareCheck from "@/assets/icons/action/square-check.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { notify } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import {
  listPasswordResets,
  handlePasswordReset,
  batchHandlePasswordResets,
} from "@/lib/api/auth";
import { AdminListCard } from "../shared/AdminListCard";
import { StatusBadge } from "./StatusBadge";
import { BatchBar } from "./BatchBar";
import { ConfirmDialog } from "@/components/admin/shared/ConfirmDialog";
import { useBatchSelection } from "./useBatchSelection";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import type { PasswordResetItem } from "@/types/api";

export function PasswordResetsTab() {
  const { t } = useI18n();
  const [items, setItems] = useState<PasswordResetItem[]>([]);
  const [loading, setLoading] = useState(true);
  // P0-2：?filter=all 才显示全部，缺省即 pending，链接依然干净
  const query = useListQuery(["filter"] as const, { filter: "pending" });
  const filter: "pending" | "all" = query.values.filter === "all" ? "all" : "pending";
  const setFilter = (v: "pending" | "all") => query.setValue("filter", v);
  const [handlingId, setHandlingId] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  // 仅 pending 项可选（已处理的申请不可再改）
  const { selected, toggle, toggleAll, clear, allSelected, setSelected } =
    useBatchSelection(items, (item) => item.status === "pending");
  const [batchLoading, setBatchLoading] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await listPasswordResets(filter === "pending" ? "pending" : undefined);
      setItems(data);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  async function handle(id: number, status: "handled" | "rejected") {
    setHandlingId(id);
    try {
      await handlePasswordReset(id, {
        status,
        admin_note: notes[id] || undefined,
      });
      await load();
    } catch {
      // 忽略
    } finally {
      setHandlingId(null);
    }
  }

  /** 批量处理：先弹组件化确认，再执行（替代原生 confirm） */
  const [pendingBatch, setPendingBatch] = useState<"handled" | "rejected" | null>(null);

  async function batchAction(status: "handled" | "rejected") {
    setPendingBatch(null);
    if (selected.size === 0) return;
    const count = selected.size;
    setBatchLoading(true);
    try {
      await batchHandlePasswordResets([...selected], status);
      notify({
        kind: "success",
        message: t("admin.notice.batchDone").replace("{count}", String(count)),
      });
      setSelected(new Set());
      await load();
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

  function statusTone(s: string) {
    if (s === "pending") return "warning" as const;
    if (s === "handled") return "success" as const;
    return "danger" as const;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          value={filter}
          onChange={(e) => setFilter(e.target.value as "pending" | "all")}
        >
          <option value="pending">{t("admin.passwordResets.filterPending")}</option>
          <option value="all">{t("admin.passwordResets.filterAll")}</option>
        </select>
        <Button
          variant="outline"
          size="sm"
          onClick={toggleAll}
          disabled={items.filter((i) => i.status === "pending").length === 0}
        >
          {allSelected ? (
            <Square className="h-4 w-4 mr-1" />
          ) : (
            <SquareCheck className="h-4 w-4 mr-1" />
          )}
          {t("admin.passwordResets.selectAll")}
        </Button>
      </div>

      {loading ? (
        <Card>
          <CardContent className="space-y-3 p-4" aria-hidden="true">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border p-3">
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="h-3 w-2/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            {t("admin.passwordResets.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <AdminListCard
              key={item.id}
              selected={selected.has(item.id)}
              selectionNode={
                item.status === "pending" ? (
                  <button
                    type="button"
                    onClick={() => toggle(item.id)}
                    className="flex items-center justify-center"
                    title={t("admin.passwordResets.selectRow")}
                  >
                    {selected.has(item.id) ? (
                      <SquareCheck className="h-4 w-4 text-primary" />
                    ) : (
                      <Square className="h-4 w-4 text-muted-foreground" />
                    )}
                  </button>
                ) : (
                  <span className="flex items-center justify-center w-4 opacity-30">
                    <Square className="h-4 w-4 text-muted-foreground" />
                  </span>
                )
              }
              title={
                <span className="inline-flex items-center gap-2">
                  <Mail className="h-4 w-4 text-muted-foreground" />
                  <span className="font-medium">{item.contact_email}</span>
                </span>
              }
              badge={
                <StatusBadge tone={statusTone(item.status)}>
                  {t(`admin.passwordResets.statuses.${item.status}`)}
                </StatusBadge>
              }
              contentClassName="space-y-3"
              footerClassName="border-t-0 pt-0"
              actions={
                item.status === "pending" ? (
                  <>
                    <Button
                      size="sm"
                      disabled={handlingId === item.id}
                      onClick={() => handle(item.id, "handled")}
                    >
                      {handlingId === item.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )}
                      {t("admin.passwordResets.markHandled")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={handlingId === item.id}
                      onClick={() => handle(item.id, "rejected")}
                    >
                      <X className="h-4 w-4" />
                      {t("admin.passwordResets.markRejected")}
                    </Button>
                  </>
                ) : undefined
              }
            >
              {item.username_hint && (
                <div className="text-sm">
                  <span className="text-muted-foreground">{t("admin.passwordResets.colUsername")}：</span>
                  {item.username_hint}
                </div>
              )}
              <div className="text-sm">
                <span className="text-muted-foreground">{t("admin.passwordResets.colReason")}：</span>
                {item.reason}
              </div>
              <div className="text-xs text-muted-foreground">
                {t("admin.passwordResets.colCreatedAt")}：<FormattedUserActionTime utcIso={item.created_at} />
              </div>

              {item.status === "pending" && (
                <Textarea
                  placeholder={t("admin.passwordResets.adminNotePlaceholder")}
                  value={notes[item.id] || ""}
                  onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })}
                  rows={2}
                />
              )}

              {item.admin_note && item.status !== "pending" && (
                <div className="text-sm border-t border-border pt-2">
                  <span className="text-muted-foreground">{t("admin.passwordResets.adminNote")}：</span>
                  {item.admin_note}
                </div>
              )}
            </AdminListCard>
          ))}
        </div>
      )}

      {/* 浮动批量操作栏：有选中项时显示在右下角 */}
      {selected.size > 0 && (
        <BatchBar
          countLabel={t("admin.passwordResets.selected").replace("{count}", String(selected.size))}
          loading={batchLoading}
          cancelLabel={t("common.cancel")}
          onCancel={() => setSelected(new Set())}
          actions={[
            {
              key: "handled",
              label: t("admin.passwordResets.batchHandled"),
              icon: CheckCheck,
              variant: "default",
              onClick: () => setPendingBatch("handled"),
            },
            {
              key: "rejected",
              label: t("admin.passwordResets.batchRejected"),
              icon: XCircle,
              variant: "destructive",
              onClick: () => setPendingBatch("rejected"),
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
          pendingBatch
            ? t(`admin.passwordResets.batchConfirm.${pendingBatch}`).replace(
                "{count}",
                String(selected.size)
              )
            : ""
        }
        tone={pendingBatch === "rejected" ? "danger" : "default"}
        confirmLabel={
          pendingBatch === "rejected"
            ? t("admin.passwordResets.batchRejected")
            : t("admin.passwordResets.batchHandled")
        }
        onConfirm={() => {
          if (pendingBatch) void batchAction(pendingBatch);
        }}
        busy={batchLoading}
      />
    </div>
  );
}
