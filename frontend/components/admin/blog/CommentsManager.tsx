"use client";

/**
 * 博客评论管理组件（后台）
 *
 * 双布尔软删除矩阵：
 * - is_deleted=true  → 用户自删（公开列表不可见，后台留存）
 * - is_hidden=true   → 管理员屏蔽（公开列表不可见，后台留存）
 * - 两者可独立为 True
 *
 * 管理员两个操作：
 * - 屏蔽/取消屏蔽：is_hidden 切换（软删除，可恢复）
 * - 永久物理删除：DELETE 数据库行（不可逆，需确认弹窗）
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Eye from "@/assets/icons/status/eye.svg";
import EyeOff from "@/assets/icons/status/eye-off.svg";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import MessageSquare from "@/assets/icons/status/message-square.svg";
import Power from "@/assets/icons/action/power.svg";
import Trash2 from "@/assets/icons/action/trash-2.svg";
import { useI18n } from "@/i18n/provider";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import { notify } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/admin/review/StatusBadge";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import {
  adminDeleteComment,
  adminGetCommentSettings,
  adminHideComment,
  adminListComments,
  adminUnhideComment,
  adminUpdateCommentSettings,
} from "@/lib/api/comments";
import type { CommentAdmin, CommentStatusLabel } from "@/types/api";

const PAGE_SIZE = 20;

/** 状态徽章色调 */
const STATUS_TONE: Record<
  CommentStatusLabel,
  "success" | "warning" | "info" | "neutral"
> = {
  normal: "success",
  user_deleted: "neutral",
  admin_hidden: "warning",
  user_deleted_and_admin_hidden: "warning",
};

/** 状态 i18n key 映射 */
const STATUS_I18N_KEY: Record<CommentStatusLabel, string> = {
  normal: "admin.comments.statusNormal",
  user_deleted: "admin.comments.statusUserDeleted",
  admin_hidden: "admin.comments.statusAdminHidden",
  user_deleted_and_admin_hidden: "admin.comments.statusUserDeletedAndAdminHidden",
};

/** 筛选器取值 */
type StatusFilter = "" | "normal" | "user_deleted" | "admin_hidden";

export function CommentsManager() {
  const { t, locale } = useI18n();

  const [items, setItems] = useState<CommentAdmin[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 搜索 + 状态筛选 + 分页：P0-2 起一律写进 URL，刷新/分享可还原
  const listQuery = useListQuery(
    ["q", "status", "page"] as const,
    { page: "1" }
  );
  const query = listQuery.values.q;
  const statusFilter = listQuery.values.status as StatusFilter;
  const page = Math.max(1, Number(listQuery.values.page) || 1);
  // 输入草稿：防抖 300ms 后提交到 URL
  const [q, setQ] = useState(query);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // 全局评论开关
  const [globalEnabled, setGlobalEnabled] = useState(true);
  const [toggling, setToggling] = useState(false);

  // 操作中（按评论 id）
  const [actingId, setActingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: Parameters<typeof adminListComments>[0] = {
        q: query || undefined,
        page,
        page_size: PAGE_SIZE,
      };
      if (statusFilter === "normal") {
        params.is_deleted = false;
        params.is_hidden = false;
      } else if (statusFilter === "user_deleted") {
        params.is_deleted = true;
      } else if (statusFilter === "admin_hidden") {
        params.is_hidden = true;
      }
      const res = await adminListComments(params);
      setItems(res.items);
      setTotal(res.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, query, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    adminGetCommentSettings()
      .then((s) => setGlobalEnabled(s.comments_enabled))
      .catch(() => setGlobalEnabled(true));
  }, []);

  // 搜索输入：即时反馈草稿值，防抖 300ms 后写 URL（页码回默认）
  function handleSearch(value: string) {
    setQ(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(
      () => listQuery.setMany({ q: value, page: "" }),
      300
    );
  }

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  async function handleToggleGlobal() {
    if (toggling) return;
    setToggling(true);
    try {
      const next = !globalEnabled;
      const s = await adminUpdateCommentSettings(next);
      setGlobalEnabled(s.comments_enabled);
      notify({
        kind: "success",
        message: s.comments_enabled
          ? t("admin.comments.globalOn")
          : t("admin.comments.globalOff"),
      });
      await load();
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setToggling(false);
    }
  }

  /** 屏蔽 / 永久删除：统一走 DangerConfirm（输入昵称解锁） */
  const [moderation, setModeration] = useState<{
    kind: "hide" | "delete";
    comment: CommentAdmin;
  } | null>(null);
  const [moderating, setModerating] = useState(false);

  async function runModeration() {
    if (!moderation) return;
    const { kind, comment } = moderation;
    setModerating(true);
    try {
      if (kind === "hide") {
        await adminHideComment(comment.id);
        notify({ kind: "success", message: t("admin.comments.hidden") });
      } else {
        await adminDeleteComment(comment.id);
        notify({ kind: "success", message: t("admin.comments.deleted") });
      }
      setModeration(null);
      await load();
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setModerating(false);
    }
  }

  async function handleUnhide(id: number) {
    setActingId(id);
    try {
      await adminUnhideComment(id);
      notify({ kind: "success", message: t("admin.comments.unhidden") });
      await load();
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setActingId(null);
    }
  }

  function statusLabel(s: CommentStatusLabel) {
    return t(STATUS_I18N_KEY[s]);
  }

  /** 属地展示：zh 系语言用 location_zh，其余用 location_en；特殊枚举走 i18n */
  function locationLabel(c: CommentAdmin): string | null {
    const raw = locale.startsWith("zh") ? c.location_zh : c.location_en;
    if (!raw) return null;
    if (raw === "local") return t("comments.locLocal");
    if (raw === "intranet") return t("comments.locIntranet");
    return raw;
  }

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-destructive py-2">{error}</p>}

      {/* 全局评论开关 */}
      <Card>
        <CardContent className="py-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Power className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">{t("admin.comments.globalTitle")}</p>
                <p className="text-xs text-muted-foreground">
                  {t("admin.comments.globalDesc")}
                </p>
              </div>
            </div>
            <Button
              variant={globalEnabled ? "destructive" : "default"}
              size="sm"
              onClick={handleToggleGlobal}
              disabled={toggling}
            >
              {toggling && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {globalEnabled ? t("admin.comments.globalDisable") : t("admin.comments.globalEnable")}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <CardTitle className="text-base flex items-center gap-2">
              <MessageSquare className="h-4 w-4" />
              {total} {t("admin.comments.colContent")}
            </CardTitle>
            <div className="flex items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => listQuery.setMany({ status: e.target.value, page: "" })}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                aria-label={t("admin.comments.colStatus")}
              >
                <option value="">{t("admin.comments.filterAllStatus")}</option>
                <option value="normal">{t("admin.comments.filterNormal")}</option>
                <option value="user_deleted">{t("admin.comments.filterUserDeleted")}</option>
                <option value="admin_hidden">{t("admin.comments.filterAdminHidden")}</option>
              </select>
              <Input
                placeholder={t("admin.comments.searchPlaceholder")}
                value={q}
                onChange={(e) => handleSearch(e.target.value)}
                className="max-w-xs"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div aria-hidden="true">
              <div className="flex gap-3 border-b border-border pb-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-3 flex-1" />
                ))}
              </div>
              {Array.from({ length: 6 }).map((_, r) => (
                <div key={r} className="flex gap-3 py-3">
                  {Array.from({ length: 5 }).map((_, c) => (
                    <Skeleton key={c} className="h-3 flex-1" />
                  ))}
                </div>
              ))}
            </div>
          ) : error ? (
            <p className="text-sm text-destructive py-8 text-center">{error}</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              {t("admin.comments.empty")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">{t("admin.comments.colContent")}</th>
                    <th className="px-3 py-2">{t("admin.comments.colAuthor")}</th>
                    <th className="px-3 py-2 hidden md:table-cell">{t("admin.comments.colPost")}</th>
                    <th className="px-3 py-2 hidden lg:table-cell">{t("admin.comments.colIp")}</th>
                    <th className="px-3 py-2 hidden md:table-cell">{t("admin.comments.colLocation")}</th>
                    <th className="px-3 py-2">{t("admin.comments.colStatus")}</th>
                    <th className="px-3 py-2 hidden sm:table-cell">{t("admin.comments.colCreatedAt")}</th>
                    <th className="px-3 py-2 text-right">{t("admin.comments.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((c) => {
                    const isHidden = c.is_hidden;
                    const isActing = actingId === c.id;
                    return (
                      <tr key={c.id} className="border-t border-border hover:bg-muted/30">
                        <td className="px-3 py-2 max-w-[240px]">
                          <p className="truncate" title={c.content}>{c.content}</p>
                        </td>
                        <td className="px-3 py-2 font-medium whitespace-nowrap">{c.author_name}</td>
                        <td className="px-3 py-2 text-muted-foreground max-w-[160px] truncate hidden md:table-cell">
                          {c.post_title ?? "—"}
                        </td>
                        {/* 完整 IP 仅后台展示 */}
                        <td className="px-3 py-2 font-mono text-xs hidden lg:table-cell">
                          {c.submit_ip ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground text-xs whitespace-nowrap hidden md:table-cell">
                          {locationLabel(c) ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge tone={STATUS_TONE[c.status_label]}>
                            {statusLabel(c.status_label)}
                          </StatusBadge>
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap hidden sm:table-cell">
                          <FormattedUserActionTime utcIso={c.created_at} />
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex justify-end gap-1">
                            {isHidden ? (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleUnhide(c.id)}
                                disabled={isActing}
                                aria-label={t("admin.comments.unhideBtn")}
                                title={t("admin.comments.unhideBtn")}
                              >
                                {isActing ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Eye className="h-4 w-4 text-emerald-600" />
                                )}
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => setModeration({ kind: "hide", comment: c })}
                                disabled={isActing}
                                aria-label={t("admin.comments.hideBtn")}
                                title={t("admin.comments.hideBtn")}
                              >
                                {isActing ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <EyeOff className="h-4 w-4 text-destructive" />
                                )}
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setModeration({ kind: "delete", comment: c })}
                              disabled={isActing}
                              aria-label={t("admin.comments.deleteBtn")}
                              title={t("admin.comments.deleteBtn")}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* 分页（服务端分页） */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-4 pt-4 border-t border-border">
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
                  onClick={() => listQuery.setValue("page", String(Math.max(1, page - 1)))}
                >
                  {t("admin.security.prev")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => listQuery.setValue("page", String(Math.min(totalPages, page + 1)))}
                >
                  {t("admin.security.next")}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 屏蔽 / 永久删除确认：删除评论需逐字输入昵称 */}
      <DangerConfirm
        open={moderation !== null}
        onOpenChange={(o) => {
          if (!o) setModeration(null);
        }}
        title={
          moderation?.kind === "delete"
            ? t("admin.comments.deleteBtn")
            : t("admin.comments.hideBtn")
        }
        description={
          moderation?.kind === "delete"
            ? t("admin.comments.deleteConfirm")
            : t("admin.comments.hideConfirm")
        }
        phrase={moderation?.comment.author_name ?? ""}
        confirmLabel={
          moderation?.kind === "delete"
            ? t("admin.comments.deleteBtn")
            : t("admin.comments.hideBtn")
        }
        onConfirm={runModeration}
        busy={moderating}
      />
    </div>
  );
}
