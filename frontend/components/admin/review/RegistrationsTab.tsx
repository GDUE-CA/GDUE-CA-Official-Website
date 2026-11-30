/**
 * 审核中心 - 报名审核 Tab
 * 迁移自原 /admin/registrations 页：活动报名 + 社团报名合并列表，
 * 支持类型/活动/状态筛选、自动翻译、批量审核、导出、手动补录
 */
"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import UserPlus from "@/assets/icons/user/user-plus.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/notice";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { listActivities } from "@/lib/api/activities";
import {
  listRegistrationsPaged,
  setRegistrationStatus,
  batchSetRegistrationStatus,
  exportRegistrationsUrl,
  type RegistrationListParams,
  type RegistrationSortKey,
} from "@/lib/api/register";
import { batchTranslate } from "@/lib/api/translations";
import { StatusBadge } from "./StatusBadge";
import { BatchBar } from "./BatchBar";
import { useBatchSelection } from "./useBatchSelection";
import { AdminList } from "@/components/admin/shared/AdminList";
import { ConfirmDialog } from "@/components/admin/shared/ConfirmDialog";
import { ManualRegistrationDialog } from "./ManualRegistrationDialog";
import { useEffectivePermissions } from "@/lib/permissions";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import type {
  Activity,
  Registration,
  RegistrationStatus,
  RegistrationType,
  TranslationResult,
} from "@/types/api";
import Download from "@/assets/icons/action/download.svg";
import Check from "@/assets/icons/action/check.svg";
import X from "@/assets/icons/action/x.svg";
import Languages from "@/assets/icons/navigation/languages.svg";
import CheckCheck from "@/assets/icons/action/check-check.svg";
import XCircle from "@/assets/icons/status/x-circle.svg";
import Square from "@/assets/icons/action/square.svg";
import SquareCheck from "@/assets/icons/action/square-check.svg";

const STATUSES: RegistrationStatus[] = ["pending", "approved", "rejected", "checked_in"];
const TYPES: RegistrationType[] = ["activity", "club"];
/** 每页条数：与后端 /api/registrations 默认 per_page 保持一致 */
const PAGE_SIZE = 50;

function typeLabel(t: RegistrationType, tfn: (k: string) => string) {
  return t === "activity" ? tfn("admin.registrations.typeActivity") : tfn("admin.registrations.typeClub");
}

export function RegistrationsTab() {
  const { t, locale } = useI18n();
  const { can } = useEffectivePermissions();
  const canManage = can("review.registrations", "manage");
  const [items, setItems] = useState<Registration[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  // P0-2：筛选条件与 URL 同步（?activity_id=&status=&type=），刷新、前进后退、分享链接都能还原同一屏
  // P2：排序也写进 URL（?sort=&order=），分页/刷新后跨页顺序一致；页码同样进 URL
  const query = useListQuery(
    ["activity_id", "status", "type", "sort", "order", "page"] as const
  );
  const activityId = query.values.activity_id;
  const status = query.values.status;
  const typeFilter = query.values.type;
  const setActivityId = (v: string) => query.setValue("activity_id", v);
  const setStatus = (v: string) => query.setValue("status", v);
  const setTypeFilter = (v: string) => query.setValue("type", v);
  /** 服务端排序状态（空串 = 后端默认顺序：提交时间倒序） */
  const sortKey = query.values.sort ?? "";
  const sortOrder: "asc" | "desc" =
    query.values.order === "asc" ? "asc" : "desc";
  const remoteSort = sortKey
    ? { key: sortKey, dir: sortOrder }
    : null;
  /** 服务端分页：之前没有分页控件，超过 50 条报名会被静默截断 */
  const rawPage = Math.max(1, Number(query.values.page) || 1);
  const [total, setTotal] = useState(0);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // 筛选后总数变少时把页码收回最后一页，避免停在空白页
  const page = Math.min(rawPage, totalPages);
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<Registration | null>(null);
  // 手动补录弹窗
  const [manualOpen, setManualOpen] = useState(false);
  // 自动翻译：key = r{id}.{field}
  const [trans, setTrans] = useState<Record<string, TranslationResult>>({});
  const [showOriginal, setShowOriginal] = useState(false);

  const { selected, toggle, toggleAll, clear, allSelected, someSelected, setSelected } =
    useBatchSelection(items, (r) => r.status !== "checked_in");
  const [batchLoading, setBatchLoading] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const params: RegistrationListParams = {
        page,
        per_page: PAGE_SIZE,
      };
      if (activityId) params.activity_id = Number(activityId);
      if (status) params.status = status as RegistrationStatus;
      if (typeFilter) params.registration_type = typeFilter as RegistrationType;
      // 排序交给后端：列表已服务端分页，本地排只会排到当前这一页
      if (sortKey) {
        params.sort = sortKey as RegistrationSortKey;
        params.order = sortOrder;
      }
      const res = await listRegistrationsPaged(params);
      setItems(res.items);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    listActivities().then(setActivities).catch(() => setActivities([]));
  }, []);

  useEffect(() => {
    refresh();
    // 筛选或排序一变就清空多选：避免把上一次视图里勾的人带到新视图里批量处理
    clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activityId, status, typeFilter, sortKey, sortOrder, page]);

  /** 列表变化或显示语言变化时，自动把非当前语言的文本批量翻译 */
  useEffect(() => {
    if (items.length === 0) {
      setTrans({});
      return;
    }
    const batch = [];
    for (const r of items) {
      if (r.content_lang && r.content_lang !== locale) {
        if (r.introduction) batch.push({ key: `r${r.id}.introduction`, text: r.introduction.slice(0, 2000), source_lang: r.content_lang });
        if (r.college) batch.push({ key: `r${r.id}.college`, text: r.college, source_lang: r.content_lang });
        if (r.major) batch.push({ key: `r${r.id}.major`, text: r.major, source_lang: r.content_lang });
        if (r.position) batch.push({ key: `r${r.id}.position`, text: r.position, source_lang: r.content_lang });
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

  /** 取翻译后的字段值（查看原文时返回原文） */
  function tv(r: Registration, field: "introduction" | "college" | "major" | "position"): string {
    if (!showOriginal) {
      const res = trans[`r${r.id}.${field}`];
      if (res?.translated) return res.text;
    }
    return (r[field] as string | null) ?? "—";
  }

  const hasTranslation = (r: Registration) =>
    Boolean(trans[`r${r.id}.introduction`]?.translated ||
      trans[`r${r.id}.college`]?.translated ||
      trans[`r${r.id}.major`]?.translated ||
      trans[`r${r.id}.position`]?.translated);

  async function changeStatus(id: number, newStatus: RegistrationStatus) {
    try {
      await setRegistrationStatus(id, newStatus);
      await refresh();
      setDetail(null);
    } catch (e) {
      notify({
        kind: "error",
        message: t("admin.notice.failed"),
        description: e instanceof Error ? e.message : undefined,
        timeout: 6000,
      });
    }
  }

  /** 批量改状态：先弹组件化确认，再执行（替代原生 confirm） */
  const [pendingBatch, setPendingBatch] = useState<"approved" | "rejected" | null>(null);

  async function batchAction(newStatus: "approved" | "rejected") {
    setPendingBatch(null);
    if (selected.size === 0) return;
    setBatchLoading(true);
    try {
      const res = await batchSetRegistrationStatus([...selected], newStatus);
      const done = selected.size - res.skipped.length;
      notify({
        kind: "success",
        message: t("admin.notice.batchDone").replace("{count}", String(done)),
      });
      if (res.skipped.length > 0) {
        notify({
          kind: "warning",
          message: t("admin.registrations.batchSkipped").replace("{count}", String(res.skipped.length)),
          timeout: 6000,
        });
      }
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

  function exportFile(fmt: "csv" | "xlsx") {
    // club 类型导出：用 registration_type=club
    if (typeFilter === "club") {
      window.open(
        exportRegistrationsUrl({ registrationType: "club", fmt }),
        "_blank"
      );
      return;
    }
    // activity 类型必须指定 activity_id
    if (!activityId) {
      notify({ kind: "warning", message: t("register.selectEvent") });
      return;
    }
    window.open(
      exportRegistrationsUrl({ activityId: Number(activityId), fmt }),
      "_blank"
    );
  }

  const selectable = items.filter((r) => r.status !== "checked_in");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-3">
          <select
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="">{t("admin.registrations.filterType")}</option>
            {TYPES.map((tp) => (
              <option key={tp} value={tp}>{typeLabel(tp, t)}</option>
            ))}
          </select>
          <select
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={activityId}
            onChange={(e) => setActivityId(e.target.value)}
            disabled={typeFilter === "club"}
          >
            <option value="">{t("admin.registrations.filterActivity")}</option>
            {activities.map((a) => (
              <option key={a.id} value={a.id}>{a.title}</option>
            ))}
          </select>
          <select
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">{t("admin.registrations.filterStatus")}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{t(`admin.registrations.statuses.${s}`)}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <Button variant="outline" size="sm" onClick={() => setManualOpen(true)}>
              <UserPlus className="h-4 w-4 mr-1" />
              {t("admin.review.manualCreate")}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={toggleAll} disabled={selectable.length === 0}>
            {allSelected ? (
              <Square className="h-4 w-4 mr-1" />
            ) : (
              <SquareCheck className="h-4 w-4 mr-1" />
            )}
            {t("admin.registrations.selectAll")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => exportFile("csv")}>
            <Download className="h-4 w-4 mr-1" />
            {t("admin.registrations.exportCsv")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => exportFile("xlsx")}>
            <Download className="h-4 w-4 mr-1" />
            {t("admin.registrations.exportXlsx")}
          </Button>
        </div>
      </div>

      {loading ? (
        <Card>
          <CardContent className="p-0">
            {/* V1.0 P0-3：加载态用骨架屏，与「暂无报名记录」的空态明确区分 */}
            <AdminList<Registration>
              loading
              rows={[]}
              rowKey={(r) => r.id}
              columns={[]}
              mobileTitle={() => null}
            />
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            {t("admin.registrations.empty")}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <AdminList<Registration>
              settingsId="admin.review.registrations"
              remoteSort={remoteSort}
              onSortChange={(next) =>
                query.setMany({
                  sort: next?.key ?? "",
                  order: next?.dir ?? "",
                })
              }
              rows={items}
              rowKey={(r) => r.id}
              tableClassName="w-full text-sm"
              tableHeadClassName="bg-muted/50 text-left text-xs uppercase text-muted-foreground"
              headRowClassName=""
              headerCellBaseClassName="px-3 py-2"
              cellBaseClassName="px-3 py-2"
              headerCellTextClassName=""
              selectionHeaderClassName="w-10"
              actionsContainerClassName="flex gap-1"
              actionsHeaderClassName="text-left"
              rowClassName={(r) =>
                `border-t border-border hover:bg-muted/30 ${selected.has(r.id) ? "bg-primary/5" : ""}`
              }
              selectable
              selectedKeys={selected}
              allSelected={allSelected}
              indeterminate={someSelected && !allSelected}
              onToggleAll={toggleAll}
              onToggleOne={(r) => toggle(r.id)}
              isRowSelectable={(r) => r.status !== "checked_in"}
              selectAllLabel={t("admin.registrations.selectAll")}
              renderHeaderSelection={() => (
                <button
                  type="button"
                  onClick={toggleAll}
                  className="flex items-center justify-center text-muted-foreground hover:text-foreground"
                  title={t("admin.registrations.selectAll")}
                >
                  {allSelected ? (
                    <SquareCheck className="h-4 w-4 text-primary" />
                  ) : someSelected ? (
                    <Square className="h-4 w-4 text-primary fill-primary/40" />
                  ) : (
                    <Square className="h-4 w-4" />
                  )}
                </button>
              )}
              renderRowSelection={(r) => (
                <button
                  type="button"
                  onClick={() => toggle(r.id)}
                  disabled={r.status === "checked_in"}
                  className="flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed"
                  title={
                    r.status !== "checked_in"
                      ? t("admin.registrations.selectRow")
                      : t("admin.registrations.checkedInLock")
                  }
                >
                  {selected.has(r.id) ? (
                    <SquareCheck className="h-4 w-4 text-primary" />
                  ) : (
                    <Square className="h-4 w-4 text-muted-foreground" />
                  )}
                </button>
              )}
              mobileTitle={(r) => r.name}
              mobileBadge={(r) => (
                <StatusBadge
                  tone={
                    r.status === "pending"
                      ? "warning"
                      : r.status === "approved"
                        ? "success"
                        : r.status === "rejected"
                          ? "danger"
                          : "info"
                  }
                >
                  {t(`admin.registrations.statuses.${r.status}`)}
                </StatusBadge>
              )}
              columns={[
                {
                  key: "type",
                  header: t("admin.registrations.colType"),
                  mobileLabel: t("admin.registrations.colType"),
                  render: (r) => (
                    <StatusBadge tone={r.registration_type === "club" ? "success" : "info"}>
                      {typeLabel(r.registration_type, t)}
                    </StatusBadge>
                  ),
                },
                {
                  key: "name",
                  sortable: true,
                  header: t("admin.registrations.colName"),
                  cellClassName: "font-medium",
                  mobileLabel: t("admin.registrations.colName"),
                  render: (r) => (
                    <>
                      {r.name}
                      <div className="font-mono text-[10px] text-muted-foreground mt-0.5">
                        {r.receipt_code}
                      </div>
                    </>
                  ),
                },
                {
                  key: "student_id",
                  sortable: true,
                  header: t("admin.registrations.colStudentId"),
                  cellClassName: "font-mono text-xs",
                  mobileLabel: t("admin.registrations.colStudentId"),
                  mobileMono: true,
                  render: (r) => r.student_id,
                },
                {
                  key: "college",
                  sortable: true,
                  header: t("admin.registrations.colCollege"),
                  headerClassName: "hidden md:table-cell",
                  cellClassName: "hidden md:table-cell",
                  mobileLabel: t("admin.registrations.colCollege"),
                  render: (r) => tv(r, "college"),
                },
                {
                  key: "major",
                  header: t("admin.registrations.colMajor"),
                  headerClassName: "hidden lg:table-cell",
                  cellClassName: "hidden lg:table-cell",
                  mobileLabel: t("admin.registrations.colMajor"),
                  render: (r) => tv(r, "major"),
                },
                {
                  key: "phone",
                  header: t("admin.registrations.colPhone"),
                  cellClassName: "font-mono text-xs whitespace-nowrap",
                  mobileLabel: t("admin.registrations.colPhone"),
                  mobileMono: true,
                  render: (r) => `${r.phone_cc} ${r.phone_number}`,
                },
                {
                  key: "status",
                  sortable: true,
                  header: t("admin.registrations.colStatus"),
                  // 状态徽标在移动端卡片右上角展示
                  render: (r) => (
                    <StatusBadge
                      tone={
                        r.status === "pending"
                          ? "warning"
                          : r.status === "approved"
                            ? "success"
                            : r.status === "rejected"
                              ? "danger"
                              : "info"
                      }
                    >
                      {t(`admin.registrations.statuses.${r.status}`)}
                    </StatusBadge>
                  ),
                },
                {
                  key: "source",
                  header: t("admin.review.colSource"),
                  headerClassName: "hidden sm:table-cell",
                  cellClassName: "hidden sm:table-cell",
                  mobileLabel: t("admin.review.colSource"),
                  render: (r) => (
                    <StatusBadge tone={r.source === "manual" ? "info" : "neutral"}>
                      {r.source === "manual"
                        ? t("admin.review.sourceManual")
                        : t("admin.review.sourceForm")}
                    </StatusBadge>
                  ),
                },
                {
                  key: "submitted_at",
                  sortable: true,
                  header: t("admin.registrations.colSubmittedAt"),
                  headerClassName: "hidden sm:table-cell",
                  cellClassName:
                    "hidden sm:table-cell text-xs text-muted-foreground whitespace-nowrap",
                  mobileLabel: t("admin.registrations.colSubmittedAt"),
                  render: (r) => <FormattedUserActionTime utcIso={r.submitted_at} />,
                },
              ]}
              actionsHeader={t("admin.activities.actions")}
              actions={(r) => (
                <Button size="sm" variant="ghost" onClick={() => setDetail(r)}>
                  {t("admin.registrations.viewDetail")}
                </Button>
              )}
            />
          </CardContent>
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-border px-3 py-2">
              <span className="text-xs text-muted-foreground">
                {t("admin.security.pageInfo")
                  .replace("{page}", String(page))
                  .replace("{total}", String(totalPages))}
              </span>
              <div className="flex gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => query.setValue("page", String(page - 1))}
                >
                  {t("admin.security.prev")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => query.setValue("page", String(page + 1))}
                >
                  {t("admin.security.next")}
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{detail?.name}</DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <code className="rounded bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                  {detail.receipt_code}
                </code>
                {hasTranslation(detail) && (
                  <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setShowOriginal(!showOriginal)}>
                    <Languages className="h-3.5 w-3.5 mr-1" />
                    {showOriginal ? t("admin.trans.hideOriginal") : t("admin.trans.showOriginal")}
                  </Button>
                )}
              </div>
              <DetailRow label={t("admin.registrations.colType")} value={typeLabel(detail.registration_type, t)} />
              <DetailRow
                label={t("admin.review.colSource")}
                value={detail.source === "manual" ? t("admin.review.sourceManual") : t("admin.review.sourceForm")}
              />
              <DetailRow label={t("admin.registrations.colStudentId")} value={detail.student_id} />
              <DetailRow label={t("admin.registrations.colCollege")} value={tv(detail, "college")} />
              <DetailRow label={t("admin.registrations.colMajor")} value={tv(detail, "major")} />
              <DetailRow label={t("admin.registrations.colPhone")} value={`${detail.phone_cc} ${detail.phone_number}`} />
              <DetailRow label={t("admin.registrations.colEmail")} value={detail.email ?? "—"} />
              <DetailRow label={t("join.form.position")} value={tv(detail, "position")} />
              <div className="space-y-1">
                <DetailRow label={t("join.form.introduction")} value={tv(detail, "introduction")} />
                {trans[`r${detail.id}.introduction`]?.translated && !showOriginal && (
                  <p className="text-xs text-muted-foreground border-l-2 border-border pl-2 whitespace-pre-wrap ml-auto max-w-[70%]">
                    {detail.introduction}
                  </p>
                )}
              </div>
              <DetailRow label={t("admin.registrations.colStatus")} value={t(`admin.registrations.statuses.${detail.status}`)} />
              {detail.checked_in_at && (
                <DetailRow
                  label={t("admin.registrations.checkedInAt")}
                  value={<FormattedUserActionTime utcIso={detail.checked_in_at} />}
                />
              )}
              {detail.remark && (
                <DetailRow label={t("admin.registrations.remark")} value={detail.remark} />
              )}
              <DetailRow
                label={t("admin.registrations.colSubmittedAt")}
                value={<FormattedUserActionTime utcIso={detail.submitted_at} />}
              />
              <DetailRow label={t("admin.registrations.submitIp")} value={<code className="text-xs">{detail.submit_ip ?? "-"}</code>} />
              {/* 审核只提供 通过/拒绝；签到由报名者凭回执码在查询页完成 */}
              <div className="flex gap-2 pt-3">
                <Button
                  size="sm"
                  onClick={() => changeStatus(detail.id, "approved")}
                  disabled={detail.status === "approved" || detail.status === "checked_in"}
                >
                  <Check className="h-4 w-4 mr-1" />{t("admin.registrations.approve")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => changeStatus(detail.id, "rejected")}
                  disabled={detail.status === "rejected" || detail.status === "checked_in"}
                >
                  <X className="h-4 w-4 mr-1" />{t("admin.registrations.reject")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ManualRegistrationDialog
        open={manualOpen}
        onOpenChange={setManualOpen}
        activities={activities}
        onCreated={() => refresh()}
      />

      {/* 浮动批量操作栏：有选中项时显示在右下角 */}
      {selected.size > 0 && (
        <BatchBar
          countLabel={t("admin.registrations.selected").replace("{count}", String(selected.size))}
          loading={batchLoading}
          cancelLabel={t("common.cancel")}
          onCancel={() => setSelected(new Set())}
          actions={[
            {
              key: "approve",
              label: t("admin.registrations.batchApprove"),
              icon: CheckCheck,
              variant: "default",
              onClick: () => setPendingBatch("approved"),
            },
            {
              key: "reject",
              label: t("admin.registrations.batchReject"),
              icon: XCircle,
              variant: "destructive",
              onClick: () => setPendingBatch("rejected"),
            },
          ]}
        />
      )}

      {/* 批量确认：替代原生 confirm，保留数量与被影响对象的可读性 */}
      <ConfirmDialog
        open={pendingBatch !== null}
        onOpenChange={(o) => {
          if (!o) setPendingBatch(null);
        }}
        title={
          pendingBatch
            ? t(`admin.registrations.batchConfirm.${pendingBatch}`).replace(
                "{count}",
                String(selected.size)
              )
            : ""
        }
        tone={pendingBatch === "rejected" ? "danger" : "default"}
        confirmLabel={
          pendingBatch === "rejected"
            ? t("admin.registrations.batchReject")
            : t("admin.registrations.batchApprove")
        }
        onConfirm={() => {
          if (pendingBatch) void batchAction(pendingBatch);
        }}
        busy={batchLoading}
      />
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="font-medium text-right break-all">{value}</span>
    </div>
  );
}
