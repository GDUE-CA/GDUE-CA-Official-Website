"use client";

/**
 * 文件资源统一管理（/admin/media）
 * 分类筛选 + 文件名搜索 + 分页 + 上传（≤20MB 白名单类型）+ 删除（含物理文件）。
 * 对应后端 /api/admin/media*。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import RefreshCw from "@/assets/icons/action/refresh-cw.svg";
import Search from "@/assets/icons/action/search.svg";
import Trash2 from "@/assets/icons/action/trash-2.svg";
import Upload from "@/assets/icons/action/upload.svg";
import { useI18n } from "@/i18n/provider";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import { notify } from "@/components/ui/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminDeleteMedia, adminListMedia, adminUploadMedia } from "@/lib/api/media";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import type { MediaCategory, MediaFile } from "@/types/api";

const CATEGORIES: (MediaCategory | "all")[] = ["all", "avatar", "blog", "cover", "member", "misc"];
const PAGE_SIZE = 20;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function MediaManager() {
  const { t } = useI18n();
  const [items, setItems] = useState<MediaFile[]>([]);
  const [total, setTotal] = useState(0);
  // P0-2：搜索/分类/页码写进 URL（?q=&category=&page=），刷新/分享都能还原
  const listQuery = useListQuery(["q", "category", "page"] as const, { category: "all", page: "1" });
  const category = listQuery.values.category as MediaCategory | "all";
  const query = listQuery.values.q;
  const page = Math.max(1, Number(listQuery.values.page) || 1);
  // 输入框即时反馈用的草稿值，防抖后才提交到 URL
  const [q, setQ] = useState(query);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [loading, setLoading] = useState(true);

  function handleSearchInput(value: string) {
    setQ(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => listQuery.setMany({ q: value, page: "" }), 300);
  }
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminListMedia({
        category: category === "all" ? undefined : category,
        q: query.trim() || undefined,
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
  }, [category, query, page, t]);

  useEffect(() => {
    load();
  }, [load]);

  // 卸载时清掉未触发的搜索防抖
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  async function handleUpload(file: File) {
    setUploading(true);
    setError(null);
    try {
      await adminUploadMedia(file, category === "all" ? "misc" : category);
      notify({ kind: "success", message: t("admin.media.uploaded") });
      // 上传成功后回到第一页（页码变化会触发重新加载）
      listQuery.setValue("page", "");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setUploading(false);
    }
  }

  const [deleteTarget, setDeleteTarget] = useState<MediaFile | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  async function runDelete(m: MediaFile) {
    setDeleteBusy(true);
    setError(null);
    try {
      await adminDeleteMedia(m.id);
      notify({ kind: "success", message: t("admin.media.deleted") });
      await load();
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setDeleteBusy(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const isImage = (mime: string) => mime.startsWith("image/") && mime !== "image/svg+xml";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{t("admin.media.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("admin.media.subtitle")}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-4 w-4" />
            {t("common.refresh")}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleUpload(file);
              e.target.value = "";
            }}
          />
          <Button size="sm" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {t("admin.media.upload")}
          </Button>
        </div>
      </div>

      {/* 分类筛选 + 搜索 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap rounded-md border border-input overflow-hidden">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => {
                listQuery.setMany({ category: c, page: "" });
              }}
              className={`px-3 h-9 text-sm transition-colors ${
                category === c
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-accent text-muted-foreground"
              }`}
            >
              {t(`admin.media.cat.${c}`)}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-48 max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => handleSearchInput(e.target.value)}
            placeholder={t("admin.media.searchPlaceholder")}
            className="pl-8"
          />
        </div>
      </div>

      {error && (
        <p className="text-sm text-destructive bg-destructive/10 px-3 py-2 rounded-md">{error}</p>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {t("admin.media.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((m) => (
            <Card key={m.id} className="overflow-hidden">
              <CardContent className="p-0">
                {/* 缩略图：图片直接预览；其他类型显示 mime 徽章块 */}
                <div className="h-32 bg-muted flex items-center justify-center">
                  {isImage(m.mime) ? (
                    <img src={m.storage_path} alt={m.original_name || m.filename} className="h-full w-full object-cover" />
                  ) : (
                    <Badge variant="secondary">{m.mime}</Badge>
                  )}
                </div>
                <div className="p-3 space-y-1">
                  <p className="text-sm font-medium truncate" title={m.original_name || m.filename}>
                    {m.original_name || m.filename}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatSize(m.size)} · {t(`admin.media.cat.${m.category}`)}
                    {m.uploader_name ? ` · @${m.uploader_name}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <FormattedUserActionTime utcIso={m.created_at} />
                  </p>
                  <div className="flex gap-1.5 pt-1">
                    <a
                      href={m.storage_path}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-muted-foreground hover:text-primary transition-colors underline underline-offset-2"
                    >
                      {t("admin.media.open")}
                    </a>
                    <span className="flex-1" />
                    <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setDeleteTarget(m)}>
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* P2：删除媒体改为输入文件名确认 */}
      <DangerConfirm
        open={!!deleteTarget}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null);
        }}
        title={t("admin.media.deleteConfirm", {
          name: deleteTarget ? deleteTarget.original_name || deleteTarget.filename : "",
        })}
        phrase={deleteTarget ? deleteTarget.original_name || deleteTarget.filename : ""}
        confirmLabel={t("common.delete")}
        busy={deleteBusy}
        onConfirm={() => {
          if (deleteTarget) return runDelete(deleteTarget);
        }}
      />

      {/* 分页 */}
      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => listQuery.setValue("page", String(Math.max(1, page - 1)))}
          >
            {t("common.prevPage")}
          </Button>
          <span className="text-muted-foreground">
            {page} / {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => listQuery.setValue("page", String(Math.min(totalPages, page + 1)))}
          >
            {t("common.nextPage")}
          </Button>
        </div>
      )}
    </div>
  );
}
