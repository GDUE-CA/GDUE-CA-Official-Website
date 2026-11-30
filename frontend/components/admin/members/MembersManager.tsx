"use client";

/**
 * 社团通讯录组件（V0.6.3 需求7 重构）
 *
 * - 列表：按职务分块展示（组头=职务/未分组+人数徽章）；搜索 / 届别 / 归档 / 职务筛选；
 *   硬顶 2000 行（截断时提示）；不再使用服务端分页
 * - 导出：CSV / Excel / vCard 三格式 + 隐私开关（剔除手机号与微信号），带当前筛选条件
 * - 批量勾选：全选当前结果 / 跨组保留，批量改届别与职务
 * - Excel 导入：下载空白模板（表头复刻成员信息表），上传后按姓名去重（跳过/更新）
 * - 创建与编辑共用 Dialog：姓名、职务、届别、简介、排序、归档开关
 * - 头像上传：前端先校验格式（JPG/PNG/WEBP）与大小（≤5MB）再调用上传接口
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import Plus from "@/assets/icons/action/plus.svg";
import Pencil from "@/assets/icons/action/pencil.svg";
import Trash2 from "@/assets/icons/action/trash-2.svg";
import UsersRound from "@/assets/icons/user/users-round.svg";
import Download from "@/assets/icons/action/download.svg";
import Upload from "@/assets/icons/action/upload.svg";
import { useI18n } from "@/i18n/provider";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusBadge } from "@/components/admin/review/StatusBadge";
import { notify } from "@/components/ui/notice";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import {
  adminListMembersGrouped,
  adminExportMembers,
  adminCreateMember,
  adminUpdateMember,
  adminDeleteMember,
  adminUploadMemberAvatar,
  adminDownloadMemberTemplate,
  adminImportMembers,
  adminBatchUpdateMembers,
} from "@/lib/api/members";
import type { Member, MemberGroup, MemberImportResult, MemberTerm } from "@/types/api";
import { useServerFieldErrors } from "@/lib/hooks/useServerFieldErrors";
import { FieldError } from "@/components/ui/field-error";

const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 与后端限制一致：5MB
const AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** 职务筛选哨兵值：未分组（后端 role_title=空串） */
const UNGROUPED = "__ungrouped__";

/** 后端请求体字段名（data-field 对位，与 1001 data.errors[].field 一致） */
type MemberField =
  | "avatar_url" | "name" | "role_title" | "term"
  | "display_order" | "bio";

export function MembersManager() {
  const { t } = useI18n();

  const [groups, setGroups] = useState<MemberGroup[]>([]);
  const [roleTitles, setRoleTitles] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 搜索（300ms 防抖）+ 届别/归档/职务筛选
  // P0-2：全部筛选写进 URL（?q=&term=&archived=&role_title=），刷新/分享都能还原
  const listQuery = useListQuery(["q", "term", "archived", "role_title"] as const);
  const query = listQuery.values.q;
  const termFilter = listQuery.values.term as "" | MemberTerm;
  const archivedFilter = listQuery.values.archived as "" | "active" | "archived";
  const roleTitleFilter = listQuery.values.role_title;
  // 输入框即时反馈用的草稿值，防抖后才提交到 URL
  const [q, setQ] = useState(query);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleSearchInput(value: string) {
    setQ(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => listQuery.setValue("q", value), 300);
  }

  // 表单
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [name, setName] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [term, setTerm] = useState<MemberTerm>("current");
  const [bio, setBio] = useState("");
  const [displayOrder, setDisplayOrder] = useState("0");
  const [archived, setArchived] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fieldErrors = useServerFieldErrors<MemberField>({ fallback: t("common.saveFailed") });
  const fe = fieldErrors.errors;

  // 批量勾选（跨页保留 id）+ 批量改届别/职务
  const [selected, setSelected] = useState<number[]>([]);
  const [batchTerm, setBatchTerm] = useState<"" | MemberTerm>("");
  const [batchRole, setBatchRole] = useState("");
  const [batching, setBatching] = useState(false);

  // Excel 导入
  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState<"skip" | "update">("skip");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<MemberImportResult | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  // 模板下载
  const [downloading, setDownloading] = useState(false);

  // 导出弹窗（格式 + 隐私开关，带当前筛选）
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<"csv" | "xlsx" | "vcf">("csv");
  const [exportSensitive, setExportSensitive] = useState(false);
  const [exporting, setExporting] = useState(false);

  /** 当前筛选条件（/grouped 与 /export 共用组装） */
  const currentFilter = useCallback(() => ({
    term: termFilter || undefined,
    archived: archivedFilter === "" ? undefined : archivedFilter === "archived",
    role_title:
      roleTitleFilter === "" ? undefined : roleTitleFilter === UNGROUPED ? "" : roleTitleFilter,
    q: query || undefined,
  }), [termFilter, archivedFilter, roleTitleFilter, query]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminListMembersGrouped(currentFilter());
      setGroups(res.groups);
      setRoleTitles(res.role_titles);
      setTruncated(res.truncated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, [currentFilter]);

  useEffect(() => {
    load();
  }, [load]);

  // 卸载时清掉未触发的搜索防抖
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  function openCreate() {
    setEditing(null);
    setName("");
    setRoleTitle("");
    setTerm("current");
    setBio("");
    setDisplayOrder("0");
    setArchived(false);
    setAvatarUrl("");
    setFormError(null);
    fieldErrors.clear();
    setOpen(true);
  }

  function openEdit(m: Member) {
    setEditing(m);
    setName(m.name);
    setRoleTitle(m.role_title ?? "");
    setTerm(m.term);
    setBio(m.bio ?? "");
    setDisplayOrder(String(m.display_order));
    setArchived(m.archived);
    setAvatarUrl(m.avatar_url ?? "");
    setFormError(null);
    fieldErrors.clear();
    setOpen(true);
  }

  /** 头像上传：先本地校验格式与大小，再调接口，成功后回填 avatar_url 预览 */
  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    fieldErrors.clear();
    if (!AVATAR_TYPES.includes(file.type)) {
      setFormError(t("admin.members.errAvatarFormat"));
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setFormError(t("admin.members.errAvatarTooLarge"));
      return;
    }
    setUploading(true);
    try {
      const res = await adminUploadMemberAvatar(file);
      setAvatarUrl(res.avatar_url);
      notify({ kind: "success", message: t("admin.members.avatarUploaded") });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      // 允许重复选择同一文件
      e.target.value = "";
    }
  }

  async function handleSave() {
    setFormError(null);
    fieldErrors.clear();
    if (!name.trim()) {
      setFormError(t("admin.activities.fieldRequired"));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        role_title: roleTitle.trim(),
        term,
        bio: bio.trim() || undefined,
        avatar_url: avatarUrl || undefined,
        display_order: Number(displayOrder) || 0,
        archived,
      };
      if (editing) {
        await adminUpdateMember(editing.id, payload);
      } else {
        await adminCreateMember(payload);
      }
      setOpen(false);
      notify({ kind: "success", message: t("admin.members.saved") });
      await load();
    } catch (err) {
      setFormError(fieldErrors.capture(err));
    } finally {
      setSaving(false);
    }
  }

  /** P2：删除成员改为输入姓名确认 */
  const [delTarget, setDelTarget] = useState<{ id: number; name: string } | null>(null);

  function handleDelete(id: number, name: string) {
    setDelTarget({ id, name });
  }

  async function runDelete() {
    if (!delTarget) return;
    const id = delTarget.id;
    try {
      await adminDeleteMember(id);
      notify({ kind: "success", message: t("admin.members.deleted") });
      setSelected((s) => s.filter((x) => x !== id));
      setDelTarget(null);
      await load();
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    }
  }

  /** 下载空白 Excel 导入模板 */
  async function handleDownloadTemplate() {
    setDownloading(true);
    try {
      const blob = await adminDownloadMemberTemplate();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "members_template.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setDownloading(false);
    }
  }

  function openImport() {
    setImportMode("skip");
    setImportError(null);
    setImportResult(null);
    if (importFileRef.current) importFileRef.current.value = "";
    setImportOpen(true);
  }

  /** 执行 Excel 批量导入 */
  async function handleImport() {
    const file = importFileRef.current?.files?.[0];
    if (!file) {
      setImportError(t("admin.members.importSelectFile"));
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      const res = await adminImportMembers(file, importMode);
      setImportResult(res);
      notify({
        kind: res.errors.length > 0 ? "warning" : "success",
        message: t("admin.members.importResult")
          .replace("{total}", String(res.total))
          .replace("{created}", String(res.created))
          .replace("{updated}", String(res.updated))
          .replace("{skipped}", String(res.skipped))
          .replace("{errors}", String(res.errors.length)),
      });
      await load();
    } catch (e) {
      setImportError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setImporting(false);
    }
  }

  function toggleSelect(id: number) {
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  }

  // 当前结果全集（分组扁平化；全选/计数共用）
  const allItems = groups.flatMap((g) => g.members);

  function toggleSelectAll() {
    const pageIds = allItems.map((m) => m.id);
    const allChecked = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
    setSelected((s) =>
      allChecked ? s.filter((id) => !pageIds.includes(id)) : [...s, ...pageIds.filter((id) => !s.includes(id))]
    );
  }

  /** 导出通讯录（当前筛选 + 格式 + 隐私开关） */
  async function handleExport() {
    setExporting(true);
    try {
      const blob = await adminExportMembers({
        ...currentFilter(),
        format: exportFormat,
        include_sensitive: exportSensitive,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `members.${exportFormat}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportOpen(false);
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  }

  /** 批量修改届别 / 职务 */
  async function handleBatchApply() {
    if (!batchTerm && !batchRole.trim()) {
      notify({ kind: "warning", message: t("admin.members.batchNeedChange") });
      return;
    }
    setBatching(true);
    try {
      const res = await adminBatchUpdateMembers({
        ids: selected,
        term: batchTerm || undefined,
        role_title: batchRole.trim() || undefined,
      });
      notify({
        kind: "success",
        message: t("admin.members.batchDone").replace("{count}", String(res.updated)),
      });
      setSelected([]);
      setBatchTerm("");
      setBatchRole("");
      await load();
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setBatching(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end gap-2 flex-wrap">
        <Button variant="outline" onClick={handleDownloadTemplate} disabled={downloading}>
          {downloading ? (
            <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
          ) : (
            <Download className="h-4 w-4 mr-1.5" />
          )}
          {downloading ? t("admin.members.downloading") : t("admin.members.templateBtn")}
        </Button>
        <Button variant="outline" onClick={openImport}>
          <Upload className="h-4 w-4 mr-1.5" />
          {t("admin.members.importBtn")}
        </Button>
        <Button variant="outline" onClick={() => setExportOpen(true)}>
          <Download className="h-4 w-4 mr-1.5" />
          {t("admin.members.exportBtn")}
        </Button>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4 mr-1.5" />
          {t("admin.members.addBtn")}
        </Button>
      </div>

      {/* 批量操作栏（勾选后出现）：改届别 / 职务 */}
      {selected.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap rounded-md border border-border bg-card px-3 py-2">
          <span className="text-sm font-medium">
            {t("admin.members.batchSelected").replace("{count}", String(selected.length))}
          </span>
          <select
            value={batchTerm}
            onChange={(e) => setBatchTerm(e.target.value as "" | MemberTerm)}
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            aria-label={t("admin.members.colTerm")}
          >
            <option value="">{t("admin.members.batchTerm")}</option>
            <option value="current">{t("admin.members.termCurrent")}</option>
            <option value="former">{t("admin.members.termFormer")}</option>
          </select>
          <Input
            placeholder={t("admin.members.batchRole")}
            value={batchRole}
            onChange={(e) => setBatchRole(e.target.value)}
            className="max-w-52"
          />
          <Button size="sm" onClick={handleBatchApply} disabled={batching}>
            {batching && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
            {t("admin.members.batchApply")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
            {t("admin.members.batchClear")}
          </Button>
        </div>
      )}

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <CardTitle className="text-base flex items-center gap-2">
              <UsersRound className="h-4 w-4" />
              {allItems.length} {t("admin.members.colName")}
            </CardTitle>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={roleTitleFilter}
                onChange={(e) => listQuery.setValue("role_title", e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                aria-label={t("admin.members.colRoleTitle")}
              >
                <option value="">{t("admin.members.filterAll")}</option>
                <option value={UNGROUPED}>{t("admin.members.groupUngrouped")}</option>
                {roleTitles.map((rt) => (
                  <option key={rt} value={rt}>
                    {rt}
                  </option>
                ))}
              </select>
              <select
                value={termFilter}
                onChange={(e) => listQuery.setValue("term", e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                aria-label={t("admin.members.colTerm")}
              >
                <option value="">{t("admin.members.filterAll")}</option>
                <option value="current">{t("admin.members.filterCurrent")}</option>
                <option value="former">{t("admin.members.filterFormer")}</option>
              </select>
              <select
                value={archivedFilter}
                onChange={(e) => listQuery.setValue("archived", e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                aria-label={t("admin.members.colArchived")}
              >
                <option value="">{t("admin.members.filterAll")}</option>
                <option value="active">{t("admin.members.filterActive")}</option>
                <option value="archived">{t("admin.members.filterArchived")}</option>
              </select>
              <Input
                placeholder={t("admin.members.searchPlaceholder")}
                value={q}
                onChange={(e) => handleSearchInput(e.target.value)}
                className="max-w-xs"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center gap-2 text-muted-foreground py-8 justify-center">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("common.loading")}
            </div>
          ) : error ? (
            <p className="text-sm text-destructive py-8 text-center">{error}</p>
          ) : allItems.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              {t("admin.members.empty")}
            </p>
          ) : (
            <div className="space-y-5">
              {/* 全选当前结果 */}
              <label className="flex items-center gap-2 px-3 text-xs text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={allItems.length > 0 && allItems.every((m) => selected.includes(m.id))}
                  onChange={toggleSelectAll}
                  className="h-4 w-4 accent-primary cursor-pointer"
                />
                {t("admin.members.selectAll")}
              </label>
              {groups.map((g) => (
                <section key={g.role_title ?? UNGROUPED} className="space-y-2">
                  {/* 组头：职务 + 人数徽章 */}
                  <div className="flex items-center gap-2 px-1">
                    <h3 className="text-sm font-semibold">
                      {g.role_title ?? t("admin.members.groupUngrouped")}
                    </h3>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {t("admin.members.groupCount").replace("{count}", String(g.members.length))}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {g.members.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center gap-3 px-3 py-2.5 rounded-md bg-muted/40 hover:bg-muted/60 transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={selected.includes(m.id)}
                          onChange={() => toggleSelect(m.id)}
                          aria-label={m.name}
                          className="h-4 w-4 accent-primary cursor-pointer shrink-0"
                        />
                        {/* 头像：有 URL 显示图片，否则回退姓名首字 */}
                        {m.avatar_url ? (
                          <img
                            src={m.avatar_url}
                            alt={m.name}
                            className="h-10 w-10 rounded-full object-cover shrink-0"
                          />
                        ) : (
                          <div className="h-10 w-10 rounded-full bg-primary/10 text-primary flex items-center justify-center text-sm font-semibold shrink-0">
                            {m.name.slice(0, 1)}
                          </div>
                        )}
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold">{m.name}</span>
                            {m.role_title && (
                              <span className="text-xs text-muted-foreground">{m.role_title}</span>
                            )}
                            <StatusBadge tone={m.term === "current" ? "info" : "neutral"}>
                              {m.term === "current"
                                ? t("admin.members.termCurrent")
                                : t("admin.members.termFormer")}
                            </StatusBadge>
                            <StatusBadge tone={m.archived ? "neutral" : "success"}>
                              {m.archived
                                ? t("admin.members.archivedYes")
                                : t("admin.members.archivedNo")}
                            </StatusBadge>
                          </div>
                          {m.bio && (
                            <p className="text-xs text-muted-foreground line-clamp-1">{m.bio}</p>
                          )}
                          {/* 花名册信息（仅管理端可见，含电话） */}
                          {(() => {
                            const parts = [
                              m.gender,
                              m.grade,
                              m.department,
                              m.major_class,
                              m.phone,
                              m.political_status,
                            ].filter(Boolean);
                            return parts.length > 0 ? (
                              <p className="text-xs text-muted-foreground line-clamp-1">
                                {parts.join(" · ")}
                              </p>
                            ) : null;
                          })()}
                        </div>
                        <div className="text-xs text-muted-foreground whitespace-nowrap hidden sm:block">
                          {t("admin.members.colDisplayOrder")}: {m.display_order}
                        </div>
                        <div className="text-xs text-muted-foreground whitespace-nowrap hidden md:block">
                          <FormattedUserActionTime utcIso={m.created_at} />
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button variant="ghost" size="icon" onClick={() => openEdit(m)} aria-label={t("admin.members.editBtn")}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => handleDelete(m.id, m.name)} aria-label={t("admin.members.deleteBtn")}>
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* 截断提示（硬顶 2000 行，替代原服务端分页） */}
          {truncated && (
            <p className="mt-4 pt-4 border-t border-border text-xs text-amber-600 dark:text-amber-400">
              {t("admin.members.truncatedHint")}
            </p>
          )}
        </CardContent>
      </Card>

      {/* 创建 / 编辑弹窗 */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent {...fieldErrors.rootProps} className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing ? t("admin.members.editBtn") : t("admin.members.addBtn")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* 头像上传 + 预览 */}
            <div className="space-y-2" data-field="avatar_url">
              <Label htmlFor="member-avatar">{t("admin.members.colAvatar")}</Label>
              <div className="flex items-center gap-3">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={name || "avatar"}
                    className="h-12 w-12 rounded-full object-cover shrink-0"
                  />
                ) : (
                  <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center text-muted-foreground shrink-0">
                    <UsersRound className="h-5 w-5" />
                  </div>
                )}
                <div className="space-y-1">
                  <Input
                    id="member-avatar"
                    aria-invalid={!!fe.avatar_url}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleAvatarChange}
                    disabled={uploading}
                    className="max-w-xs"
                  />
                  {uploading && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {t("common.loading")}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {t("admin.members.avatarHint")}
                  </p>
                </div>
              </div>
              <FieldError>{fe.avatar_url}</FieldError>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2" data-field="name">
                <Label htmlFor="member-name">{t("admin.members.colName")}</Label>
                <Input
                  id="member-name"
                  aria-invalid={!!fe.name}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <FieldError>{fe.name}</FieldError>
              </div>
              <div className="space-y-2" data-field="role_title">
                <Label htmlFor="member-role">{t("admin.members.colRoleTitle")}</Label>
                <Input
                  id="member-role"
                  aria-invalid={!!fe.role_title}
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                />
                <FieldError>{fe.role_title}</FieldError>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2" data-field="term">
                <Label htmlFor="member-term">{t("admin.members.colTerm")}</Label>
                <select
                  id="member-term"
                  aria-invalid={!!fe.term}
                  value={term}
                  onChange={(e) => setTerm(e.target.value as MemberTerm)}
                  className="w-full h-9 rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="current">{t("admin.members.termCurrent")}</option>
                  <option value="former">{t("admin.members.termFormer")}</option>
                </select>
                <FieldError>{fe.term}</FieldError>
              </div>
              <div className="space-y-2" data-field="display_order">
                <Label htmlFor="member-order">{t("admin.members.colDisplayOrder")}</Label>
                <Input
                  id="member-order"
                  aria-invalid={!!fe.display_order}
                  type="number"
                  step={1}
                  value={displayOrder}
                  onChange={(e) => setDisplayOrder(e.target.value)}
                />
                <FieldError>{fe.display_order}</FieldError>
              </div>
            </div>
            <div className="space-y-2" data-field="bio">
              <Label htmlFor="member-bio">{t("admin.members.colBio")}</Label>
              <Textarea
                id="member-bio"
                aria-invalid={!!fe.bio}
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
              />
              <FieldError>{fe.bio}</FieldError>
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={archived}
                onChange={(e) => setArchived(e.target.checked)}
                className="h-4 w-4 accent-primary cursor-pointer"
              />
              {t("admin.members.colArchived")}
            </label>
            {formError && (
              <p className="text-sm text-destructive bg-destructive/10 px-3 py-2 rounded-md">
                {formError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                {t("admin.members.cancelBtn")}
              </Button>
              <Button onClick={handleSave} disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
                {t("admin.members.saveBtn")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 导出弹窗：格式单选 + 隐私开关（带当前筛选条件） */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("admin.members.exportTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{t("admin.members.exportHint")}</p>
            <div className="space-y-2">
              <Label>{t("admin.members.exportFormat")}</Label>
              <div className="flex items-center gap-4 text-sm">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="member-export-format"
                    checked={exportFormat === "csv"}
                    onChange={() => setExportFormat("csv")}
                    className="h-4 w-4 accent-primary cursor-pointer"
                  />
                  CSV
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="member-export-format"
                    checked={exportFormat === "xlsx"}
                    onChange={() => setExportFormat("xlsx")}
                    className="h-4 w-4 accent-primary cursor-pointer"
                  />
                  Excel
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="member-export-format"
                    checked={exportFormat === "vcf"}
                    onChange={() => setExportFormat("vcf")}
                    className="h-4 w-4 accent-primary cursor-pointer"
                  />
                  vCard
                </label>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={exportSensitive}
                onChange={(e) => setExportSensitive(e.target.checked)}
                className="h-4 w-4 accent-primary cursor-pointer"
              />
              {t("admin.members.exportSensitive")}
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setExportOpen(false)}>
                {t("admin.members.cancelBtn")}
              </Button>
              <Button onClick={handleExport} disabled={exporting}>
                {exporting && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
                {exporting ? t("admin.members.exporting") : t("admin.members.exportSubmit")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 批量导入弹窗 */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("admin.members.importTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{t("admin.members.importHint")}</p>
            <div className="flex items-center gap-4 text-sm">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="member-import-mode"
                  checked={importMode === "skip"}
                  onChange={() => setImportMode("skip")}
                  className="h-4 w-4 accent-primary cursor-pointer"
                />
                {t("admin.members.importModeSkip")}
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="member-import-mode"
                  checked={importMode === "update"}
                  onChange={() => setImportMode("update")}
                  className="h-4 w-4 accent-primary cursor-pointer"
                />
                {t("admin.members.importModeUpdate")}
              </label>
            </div>
            <Input
              ref={importFileRef}
              type="file"
              accept=".xlsx,.xlsm"
              className="max-w-xs"
            />
            {importError && (
              <p className="text-sm text-destructive bg-destructive/10 px-3 py-2 rounded-md">
                {importError}
              </p>
            )}
            {importResult && (
              <div className="space-y-2 rounded-md border border-border p-3 text-sm">
                <p>
                  {t("admin.members.importResult")
                    .replace("{total}", String(importResult.total))
                    .replace("{created}", String(importResult.created))
                    .replace("{updated}", String(importResult.updated))
                    .replace("{skipped}", String(importResult.skipped))
                    .replace("{errors}", String(importResult.errors.length))}
                </p>
                {importResult.errors.length > 0 && (
                  <div className="space-y-1">
                    <p className="font-medium">{t("admin.members.importErrorsTitle")}</p>
                    <ul className="max-h-40 overflow-y-auto space-y-1 text-xs text-muted-foreground">
                      {importResult.errors.map((e, i) => (
                        <li key={i}>
                          {t("admin.members.importRow").replace("{row}", String(e.row))}
                          {e.name ? ` ${e.name}` : ""}：{e.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setImportOpen(false)}>
                {t("admin.members.cancelBtn")}
              </Button>
              <Button onClick={handleImport} disabled={importing}>
                {importing && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
                {importing ? t("admin.members.importing") : t("admin.members.importSubmit")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* P2：删除成员需输入姓名确认 */}
      <DangerConfirm
        open={delTarget !== null}
        onOpenChange={(o) => {
          if (!o) setDelTarget(null);
        }}
        title={t("admin.members.deleteBtn")}
        description={t("admin.members.deleteConfirm")}
        phrase={delTarget?.name ?? ""}
        confirmLabel={t("admin.members.deleteBtn")}
        onConfirm={runDelete}
      />
    </div>
  );
}
