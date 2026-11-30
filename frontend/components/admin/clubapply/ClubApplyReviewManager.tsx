"use client";

/**
 * 社团报名审核管理（/admin/club-apply，Module D-2，recruitment 权限）
 * 待审/全部筛选 + 搜索 + 分页 + 接纳/拒绝（拒绝必填备注）+ csv/xlsx 导出。
 * 注意：审核动作不会改动用户的学校身份字段（与学校验证流程完全隔离）。
 * 审核完成由后端发送站内信。对应后端 /api/admin/club-apply*。
 */
import { useCallback, useEffect, useState } from "react";
import Check from "@/assets/icons/action/check.svg";
import Download from "@/assets/icons/action/download.svg";
import ListPlus from "@/assets/icons/action/plus.svg";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import RefreshCw from "@/assets/icons/action/refresh-cw.svg";
import Search from "@/assets/icons/action/search.svg";
import X from "@/assets/icons/action/x.svg";
import { useI18n } from "@/i18n/provider";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AdminListCard } from "../shared/AdminListCard";
import {
  adminExportClubApplies,
  adminListClubApplies,
  adminReviewClubApply,
  adminListClubDepartments,
  adminCreateClubDepartment,
  adminUpdateClubDepartment,
  adminDeleteClubDepartment,
} from "@/lib/api/clubApply";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import type { ClubApplyRecord, ClubApplyStatus, ClubDepartment } from "@/types/api";

const STATUS_FILTERS: (ClubApplyStatus | "all")[] = ["pending", "accept", "reject", "all"];
const PAGE_SIZE = 20;

function StatusBadge({ status }: { status: ClubApplyStatus }) {
  const { t } = useI18n();
  if (status === "accept") return <Badge>{t("admin.clubApply.statusAccept")}</Badge>;
  if (status === "reject") return <Badge variant="destructive">{t("admin.clubApply.statusReject")}</Badge>;
  return <Badge variant="secondary">{t("admin.clubApply.statusPending")}</Badge>;
}

export function ClubApplyReviewManager() {
  const { t } = useI18n();
  const [items, setItems] = useState<ClubApplyRecord[]>([]);
  const [total, setTotal] = useState(0);
  // P0-2：状态/关键词/页码进 URL（?status=&q=&page=），status 缺省即 pending
  const query = useListQuery(["status", "q", "page"] as const, { status: "pending", page: "1" });
  const page = Math.max(1, Number(query.values.page) || 1);
  const statusFilter = query.values.status as ClubApplyStatus | "all";
  const q = query.values.q;
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 拒绝弹窗
  const [rejectTarget, setRejectTarget] = useState<ClubApplyRecord | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [exporting, setExporting] = useState(false);

  // 意向部门选项管理弹窗（V0.6.0 Issue6）
  const [deptOpen, setDeptOpen] = useState(false);
  const [depts, setDepts] = useState<ClubDepartment[]>([]);
  const [deptLoading, setDeptLoading] = useState(false);
  const [deptBusy, setDeptBusy] = useState(false);
  const [deleteDeptTarget, setDeleteDeptTarget] = useState<ClubDepartment | null>(null);
  const [deptError, setDeptError] = useState<string | null>(null);
  const [newDeptZh, setNewDeptZh] = useState("");
  const [newDeptEn, setNewDeptEn] = useState("");
  const [editingDeptId, setEditingDeptId] = useState<number | null>(null);
  const [editDeptZh, setEditDeptZh] = useState("");
  const [editDeptEn, setEditDeptEn] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminListClubApplies({
        status: statusFilter === "all" ? undefined : statusFilter,
        q: q.trim() || undefined,
        page,
        page_size: PAGE_SIZE,
      });
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, q, page, t]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleAccept(r: ClubApplyRecord) {
    const name = r.real_name || r.display_name || r.username || `#${r.user_id}`;
    if (!window.confirm(t("admin.clubApply.acceptConfirm", { name }))) return;
    setBusyId(r.id);
    setError(null);
    try {
      await adminReviewClubApply(r.id, { action: "accept" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject() {
    if (!rejectTarget) return;
    if (!rejectNote.trim()) {
      setError(t("admin.clubApply.rejectNoteRequired"));
      return;
    }
    setBusyId(rejectTarget.id);
    setError(null);
    try {
      await adminReviewClubApply(rejectTarget.id, {
        action: "reject",
        admin_note: rejectNote.trim(),
      });
      setRejectTarget(null);
      setRejectNote("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setBusyId(null);
    }
  }

  async function handleExport(format: "csv" | "xlsx") {
    setExporting(true);
    setError(null);
    try {
      await adminExportClubApplies(
        format,
        statusFilter === "all" ? undefined : statusFilter
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setExporting(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  /* ---------- 意向部门选项管理（V0.6.0 Issue6） ---------- */

  const loadDepts = useCallback(async () => {
    setDeptLoading(true);
    setDeptError(null);
    try {
      const res = await adminListClubDepartments();
      setDepts(res.departments);
    } catch (err) {
      setDeptError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setDeptLoading(false);
    }
  }, [t]);

  async function handleCreateDept() {
    setDeptBusy(true);
    setDeptError(null);
    try {
      const nextSort = depts.reduce((m, d) => Math.max(m, d.sort_order), -1) + 1;
      await adminCreateClubDepartment({
        name_zh: newDeptZh.trim(),
        name_en: newDeptEn.trim(),
        enabled: true,
        sort_order: nextSort,
      });
      setNewDeptZh("");
      setNewDeptEn("");
      await loadDepts();
    } catch (err) {
      setDeptError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setDeptBusy(false);
    }
  }

  function startEditDept(d: ClubDepartment) {
    setEditingDeptId(d.id);
    setEditDeptZh(d.name_zh);
    setEditDeptEn(d.name_en);
  }

  async function handleSaveDept(d: ClubDepartment) {
    setDeptBusy(true);
    setDeptError(null);
    try {
      await adminUpdateClubDepartment(d.id, {
        name_zh: editDeptZh.trim(),
        name_en: editDeptEn.trim(),
      });
      setEditingDeptId(null);
      await loadDepts();
    } catch (err) {
      setDeptError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setDeptBusy(false);
    }
  }

  async function handleToggleDept(d: ClubDepartment) {
    setDeptBusy(true);
    setDeptError(null);
    try {
      await adminUpdateClubDepartment(d.id, { enabled: !d.enabled });
      await loadDepts();
    } catch (err) {
      setDeptError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setDeptBusy(false);
    }
  }

  async function handleDeleteDept(d: ClubDepartment) {
    setDeleteDeptTarget(d);
  }

  /** P2：输入系别名确认后真正删除 */
  async function runDeleteDept(d: ClubDepartment) {
    setDeptBusy(true);
    setDeptError(null);
    try {
      await adminDeleteClubDepartment(d.id);
      await loadDepts();
      setDeleteDeptTarget(null);
    } catch (err) {
      setDeptError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setDeptBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{t("admin.clubApply.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("admin.clubApply.subtitle")}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setDeptOpen(true)}>
            <ListPlus className="h-4 w-4" />
            {t("admin.clubApply.dept.manage")}
          </Button>
          <Button variant="outline" size="sm" disabled={exporting} onClick={() => handleExport("csv")}>
            <Download className="h-4 w-4" />
            CSV
          </Button>
          <Button variant="outline" size="sm" disabled={exporting} onClick={() => handleExport("xlsx")}>
            <Download className="h-4 w-4" />
            Excel
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-4 w-4" />
            {t("common.refresh")}
          </Button>
        </div>
      </div>

      {/* 筛选 + 搜索 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-md border border-input overflow-hidden">
          {STATUS_FILTERS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                query.setMany({ status: s, page: "" });
              }}
              className={`px-3 h-9 text-sm transition-colors ${
                statusFilter === s
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-accent text-muted-foreground"
              }`}
            >
              {t(`admin.clubApply.filter.${s}`)}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => {
              query.setMany({ q: e.target.value, page: "" });
            }}
            placeholder={t("admin.clubApply.searchPlaceholder")}
            className="pl-8"
          />
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      )}

      {loading ? (
        <Card>
          <CardContent className="space-y-3 p-4" aria-hidden="true">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-40" />
                  <Skeleton className="h-3 w-24" />
                </div>
                <Skeleton className="h-8 w-20 shrink-0" />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {t("admin.clubApply.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((r) => (
            <AdminListCard
              key={r.id}
              title={
                <span className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">{r.real_name}</span>
                  <span className="text-xs text-muted-foreground">
                    {r.username ? `@${r.username}` : `#${r.user_id}`}
                  </span>
                  <Badge variant="outline">
                    {t("admin.clubApply.typeSchool")}
                  </Badge>
                  <StatusBadge status={r.status} />
                </span>
              }
              badge={
                <span className="text-xs text-muted-foreground">
                  <FormattedUserActionTime utcIso={r.created_at} />
                </span>
              }
              footerClassName="border-t-0 pt-1 justify-end"
              actions={
                r.status === "pending" ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === r.id}
                      onClick={() => {
                        setRejectTarget(r);
                        setRejectNote("");
                      }}
                    >
                      <X className="h-4 w-4" />
                      {t("admin.clubApply.reject")}
                    </Button>
                    <Button size="sm" disabled={busyId === r.id} onClick={() => handleAccept(r)}>
                      {busyId === r.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      {t("admin.clubApply.accept")}
                    </Button>
                  </>
                ) : undefined
              }
            >
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                <p><span className="text-muted-foreground">{t("admin.clubApply.phone")}：</span>{r.phone}</p>
                {r.email && (
                  <p className="truncate"><span className="text-muted-foreground">Email：</span>{r.email}</p>
                )}
                <p><span className="text-muted-foreground">{t("setting.school.studentId")}：</span>{r.student_id ?? "-"}</p>
                <p><span className="text-muted-foreground">{t("profile.schoolCollege")}：</span>{r.college ?? "-"}</p>
                <p><span className="text-muted-foreground">{t("profile.schoolMajor")}：</span>{r.major ?? "-"}</p>
                <p><span className="text-muted-foreground">{t("admin.clubApply.enrollYear")}：</span>{r.enroll_year ?? "-"}</p>
                <p><span className="text-muted-foreground">{t("admin.clubApply.className")}：</span>{r.class_name ?? "-"}</p>
              </div>
              <p className="text-sm">
                <span className="text-muted-foreground">{t("admin.clubApply.departments")}：</span>
                {(r.departments ?? []).join("、") || "-"}
              </p>
              {r.intro && (
                <p className="text-sm text-muted-foreground whitespace-pre-wrap line-clamp-4">
                  {t("admin.clubApply.intro")}：{r.intro}
                </p>
              )}
              {r.status === "reject" && (
                <p className="text-sm text-destructive">
                  {t("admin.clubApply.adminNote")}：{r.admin_note || "-"}
                </p>
              )}
              {r.status === "accept" && r.admin_note && (
                <p className="text-sm text-muted-foreground">
                  {t("admin.clubApply.adminNote")}：{r.admin_note}
                </p>
              )}
            </AdminListCard>
          ))}
        </div>
      )}

      {/* 分页 */}
      {total > PAGE_SIZE && (
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">{t("admin.clubApply.total", { total })}</p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => query.setValue("page", String(Math.max(1, page - 1)))}
            >
              {t("common.prevPage")}
            </Button>
            <span className="px-2 py-1.5 text-sm">
              {page} / {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => query.setValue("page", String(Math.min(totalPages, page + 1)))}
            >
              {t("common.nextPage")}
            </Button>
          </div>
        </div>
      )}

      {/* 拒绝弹窗（备注必填） */}
      <Dialog open={rejectTarget !== null} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("admin.clubApply.rejectTitle")}</DialogTitle>
            <DialogDescription>{t("admin.clubApply.rejectHint")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ca-reject-note">{t("admin.clubApply.adminNote")}</Label>
              <Textarea
                id="ca-reject-note"
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
                rows={3}
                maxLength={1000}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRejectTarget(null)}>
                {t("common.cancel")}
              </Button>
              <Button variant="destructive" onClick={handleReject} disabled={busyId !== null}>
                {t("admin.clubApply.rejectConfirm")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 意向部门选项管理弹窗（V0.6.0 Issue6） */}
      <Dialog
        open={deptOpen}
        onOpenChange={(o) => {
          setDeptOpen(o);
          setEditingDeptId(null);
          if (o) loadDepts();
        }}
      >
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("admin.clubApply.dept.title")}</DialogTitle>
            <DialogDescription>{t("admin.clubApply.dept.desc")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {deptError && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {deptError}
              </p>
            )}
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {deptLoading ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : depts.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t("admin.clubApply.dept.empty")}
                </p>
              ) : (
                depts.map((d) => (
                  <div key={d.id} className="rounded-md border p-2.5 text-sm">
                    {editingDeptId === d.id ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <Input
                            value={editDeptZh}
                            onChange={(e) => setEditDeptZh(e.target.value)}
                            maxLength={64}
                            placeholder={t("admin.clubApply.dept.nameZh")}
                            aria-label={t("admin.clubApply.dept.nameZh")}
                          />
                          <Input
                            value={editDeptEn}
                            onChange={(e) => setEditDeptEn(e.target.value)}
                            maxLength={64}
                            placeholder={t("admin.clubApply.dept.nameEn")}
                            aria-label={t("admin.clubApply.dept.nameEn")}
                          />
                        </div>
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={deptBusy}
                            onClick={() => setEditingDeptId(null)}
                          >
                            {t("common.cancel")}
                          </Button>
                          <Button
                            size="sm"
                            disabled={deptBusy || !editDeptZh.trim() || !editDeptEn.trim()}
                            onClick={() => handleSaveDept(d)}
                          >
                            {t("common.save")}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {d.name_zh}
                            <span className="ml-1 text-xs font-normal text-muted-foreground">
                              / {d.name_en}
                            </span>
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Badge variant={d.enabled ? "secondary" : "outline"}>
                            {d.enabled ? t("common.enabled") : t("common.disabled")}
                          </Badge>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={deptBusy}
                            onClick={() => handleToggleDept(d)}
                          >
                            {d.enabled
                              ? t("admin.clubApply.dept.disable")
                              : t("admin.clubApply.dept.enable")}
                          </Button>
                          <Button variant="outline" size="sm" disabled={deptBusy} onClick={() => startEditDept(d)}>
                            {t("admin.clubApply.dept.edit")}
                          </Button>
                          <Button variant="destructive" size="sm" disabled={deptBusy} onClick={() => handleDeleteDept(d)}>
                            {t("admin.clubApply.dept.delete")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
            {/* 新增选项 */}
            <div className="space-y-2 border-t pt-3">
              <p className="text-sm font-medium">{t("admin.clubApply.dept.add")}</p>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  value={newDeptZh}
                  onChange={(e) => setNewDeptZh(e.target.value)}
                  maxLength={64}
                  placeholder={t("admin.clubApply.dept.nameZh")}
                  aria-label={t("admin.clubApply.dept.nameZh")}
                />
                <Input
                  value={newDeptEn}
                  onChange={(e) => setNewDeptEn(e.target.value)}
                  maxLength={64}
                  placeholder={t("admin.clubApply.dept.nameEn")}
                  aria-label={t("admin.clubApply.dept.nameEn")}
                />
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={deptBusy || !newDeptZh.trim() || !newDeptEn.trim()}
                  onClick={handleCreateDept}
                >
                  {deptBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListPlus className="h-4 w-4" />}
                  {t("admin.clubApply.dept.addButton")}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* P2：删除部门改为输入部门名确认 */}
      <DangerConfirm
        open={!!deleteDeptTarget}
        onOpenChange={(next) => {
          if (!next) setDeleteDeptTarget(null);
        }}
        title={t("admin.clubApply.dept.deleteConfirm", {
          name: deleteDeptTarget?.name_zh ?? "",
        })}
        phrase={deleteDeptTarget?.name_zh ?? ""}
        confirmLabel={t("admin.clubApply.dept.delete")}
        busy={deptBusy}
        onConfirm={() => {
          if (deleteDeptTarget) return runDeleteDept(deleteDeptTarget);
        }}
      />
    </div>
  );
}
