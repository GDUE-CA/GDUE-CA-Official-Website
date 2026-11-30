"use client";

/**
 * 友链管理：列表 + 内联编辑面板（不依赖独立新建/编辑页）。
 *
 * - 列表：搜索防抖、启用状态 / 分组筛选、服务端分页；
 * - 编辑：中英双语名称与简介、URL、可选 logo、标签、配色索引与排序值；
 * - 删除：二次确认；所有写操作走后端 /api/admin/friends。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import Plus from "@/assets/icons/action/plus.svg";
import Pencil from "@/assets/icons/action/pencil.svg";
import Trash2 from "@/assets/icons/action/trash-2.svg";
import Link2 from "@/assets/icons/navigation/link-2.svg";
import { useI18n } from "@/i18n/provider";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  adminCreateFriend,
  adminDeleteFriend,
  adminListFriends,
  adminUpdateFriend,
} from "@/lib/api/friends";
import type { FriendCategory, FriendLink, FriendLinkCreate } from "@/types/api";

const PAGE_SIZE = 20;

type FormState = FriendLinkCreate & {
  id?: number;
};

const EMPTY_FORM: FormState = {
  name_zh: "",
  name_en: "",
  description_zh: "",
  description_en: "",
  url: "",
  logo_url: "",
  category: "campus",
  tag: "",
  accent: 0,
  sort_order: 0,
  enabled: true,
};

function toForm(item: FriendLink): FormState {
  return {
    id: item.id,
    name_zh: item.name_zh,
    name_en: item.name_en,
    description_zh: item.description_zh,
    description_en: item.description_en,
    url: item.url,
    logo_url: item.logo_url ?? "",
    category: item.category,
    tag: item.tag,
    accent: item.accent,
    sort_order: item.sort_order,
    enabled: item.enabled,
  };
}

export function FriendsManager() {
  const { t } = useI18n();
  const [items, setItems] = useState<FriendLink[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // P0-2：关键词 / 启用状态 / 分类 / 页码写进 URL，刷新和分享都能还原筛选
  const listQuery = useListQuery(
    ["q", "enabled", "category", "page"] as const,
    { page: "1" }
  );
  const query = listQuery.values.q;
  const enabledFilter = listQuery.values.enabled as "" | "true" | "false";
  const categoryFilter = listQuery.values.category as "" | FriendCategory;
  const page = Math.max(1, Number(listQuery.values.page) || 1);
  // 输入草稿：防抖 300ms 后写 URL
  const [q, setQ] = useState(query);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminListFriends({
        q: query || undefined,
        enabled: enabledFilter === "" ? undefined : enabledFilter === "true",
        category: categoryFilter || undefined,
        page,
        page_size: PAGE_SIZE,
      });
      setItems(res.items);
      setTotal(res.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, [query, enabledFilter, categoryFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  /** 搜索输入：即时反馈草稿值，防抖 300ms 后写 URL */
  function handleSearch(value: string) {
    setQ(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(
      () => listQuery.setMany({ q: value, page: "" }),
      300
    );
  }

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function handleSave() {
    if (!form) return;
    if (!form.name_zh.trim() || !form.name_en.trim() || !form.url.trim()) {
      setFormError(t("admin.friends.formRequired"));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload: FriendLinkCreate = {
        name_zh: form.name_zh.trim(),
        name_en: form.name_en.trim(),
        description_zh: form.description_zh?.trim() ?? "",
        description_en: form.description_en?.trim() ?? "",
        url: form.url.trim(),
        logo_url: form.logo_url?.trim() || null,
        category: form.category,
        tag: form.tag?.trim() ?? "",
        accent: form.accent ?? 0,
        sort_order: form.sort_order ?? 0,
        enabled: form.enabled ?? true,
      };
      if (form.id) await adminUpdateFriend(form.id, payload);
      else await adminCreateFriend(payload);
      notify({ kind: "success", message: t("admin.friends.saved") });
      setForm(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const [delTarget, setDelTarget] = useState<FriendLink | null>(null);
  const [delBusy, setDelBusy] = useState(false);

  async function runDelete(item: FriendLink) {
    setDelBusy(true);
    try {
      await adminDeleteFriend(item.id);
      notify({ kind: "success", message: t("admin.friends.deleted") });
      await load();
      setDelTarget(null);
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setDelBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => { setForm({ ...EMPTY_FORM }); setFormError(null); }}>
          <Plus className="mr-1.5 h-4 w-4" />
          {t("admin.friends.newBtn")}
        </Button>
      </div>

      {form && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {form.id ? t("admin.friends.editTitle") : t("admin.friends.createTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="friend-name-zh">{t("admin.friends.nameZh")}</Label>
                <Input id="friend-name-zh" value={form.name_zh} onChange={(e) => update("name_zh", e.target.value)} maxLength={64} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="friend-name-en">{t("admin.friends.nameEn")}</Label>
                <Input id="friend-name-en" value={form.name_en} onChange={(e) => update("name_en", e.target.value)} maxLength={64} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="friend-url">{t("admin.friends.url")}</Label>
              <Input id="friend-url" value={form.url} onChange={(e) => update("url", e.target.value)} placeholder="https://" maxLength={512} />
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="friend-desc-zh">{t("admin.friends.descZh")}</Label>
                <Textarea id="friend-desc-zh" value={form.description_zh} onChange={(e) => update("description_zh", e.target.value)} rows={2} maxLength={300} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="friend-desc-en">{t("admin.friends.descEn")}</Label>
                <Textarea id="friend-desc-en" value={form.description_en} onChange={(e) => update("description_en", e.target.value)} rows={2} maxLength={300} />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-2">
                <Label htmlFor="friend-category">{t("admin.friends.category")}</Label>
                <select
                  id="friend-category"
                  value={form.category}
                  onChange={(e) => update("category", e.target.value as FriendCategory)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="campus">{t("admin.friends.groupCampus")}</option>
                  <option value="community">{t("admin.friends.groupCommunity")}</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="friend-tag">{t("admin.friends.tag")}</Label>
                <Input id="friend-tag" value={form.tag} onChange={(e) => update("tag", e.target.value)} maxLength={16} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="friend-accent">{t("admin.friends.accent")}</Label>
                <select
                  id="friend-accent"
                  value={form.accent}
                  onChange={(e) => update("accent", Number(e.target.value))}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  {[0, 1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>{n + 1}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="friend-order">{t("admin.friends.sortOrder")}</Label>
                <Input id="friend-order" type="number" min={0} max={9999} value={form.sort_order} onChange={(e) => update("sort_order", Number(e.target.value))} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="friend-logo">{t("admin.friends.logoUrl")}</Label>
              <Input id="friend-logo" value={form.logo_url ?? ""} onChange={(e) => update("logo_url", e.target.value)} placeholder="https://" maxLength={512} />
            </div>

            <label className="flex w-fit items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => update("enabled", e.target.checked)}
                className="h-4 w-4 accent-foreground"
              />
              {t("admin.friends.enabled")}
            </label>

            {formError && <p className="text-sm text-destructive">{formError}</p>}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setForm(null)} disabled={saving}>
                {t("admin.friends.cancel")}
              </Button>
              <Button onClick={handleSave} disabled={saving}>
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                {t("admin.friends.save")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Link2 className="h-4 w-4" />
              {total} {t("admin.friends.colTitle")}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={enabledFilter}
                onChange={(e) => listQuery.setMany({ enabled: e.target.value, page: "" })}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                aria-label={t("admin.friends.enabled")}
              >
                <option value="">{t("admin.friends.filterAll")}</option>
                <option value="true">{t("admin.friends.filterEnabled")}</option>
                <option value="false">{t("admin.friends.filterDisabled")}</option>
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => listQuery.setMany({ category: e.target.value, page: "" })}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                aria-label={t("admin.friends.category")}
              >
                <option value="">{t("admin.friends.filterAll")}</option>
                <option value="campus">{t("admin.friends.groupCampus")}</option>
                <option value="community">{t("admin.friends.groupCommunity")}</option>
              </select>
              <Input
                placeholder={t("admin.friends.searchPlaceholder")}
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
              {/* 桌面骨架 */}
              <div className="hidden md:block">
                <div className="flex gap-3 border-b border-border pb-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="h-3 flex-1" />
                  ))}
                </div>
                {Array.from({ length: 6 }).map((_, r) => (
                  <div key={r} className="flex gap-3 py-3">
                    {Array.from({ length: 6 }).map((_, c) => (
                      <Skeleton key={c} className="h-3 flex-1" />
                    ))}
                  </div>
                ))}
              </div>
              {/* 移动骨架 */}
              <div className="space-y-3 md:hidden">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="space-y-2.5 rounded-xl border border-border p-3">
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-3 w-3/4" />
                    <Skeleton className="h-3 w-2/3" />
                  </div>
                ))}
              </div>
            </div>
          ) : error ? (
            <p className="py-8 text-center text-sm text-destructive">{error}</p>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("admin.friends.empty")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">{t("admin.friends.colSite")}</th>
                    <th className="px-3 py-2">{t("admin.friends.colGroup")}</th>
                    <th className="hidden px-3 py-2 md:table-cell">{t("admin.friends.colTag")}</th>
                    <th className="hidden px-3 py-2 sm:table-cell">{t("admin.friends.colStatus")}</th>
                    <th className="hidden px-3 py-2 lg:table-cell">{t("admin.friends.colOrder")}</th>
                    <th className="px-3 py-2 text-right">{t("admin.friends.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-t border-border hover:bg-muted/30">
                      <td className="max-w-[280px] px-3 py-2">
                        <div className="truncate font-medium">{item.name_zh}</div>
                        <div className="truncate font-mono text-xs text-muted-foreground">{item.url}</div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant="outline">
                          {item.category === "campus"
                            ? t("admin.friends.groupCampus")
                            : t("admin.friends.groupCommunity")}
                        </Badge>
                      </td>
                      <td className="hidden px-3 py-2 md:table-cell">{item.tag || "—"}</td>
                      <td className="hidden px-3 py-2 sm:table-cell">
                        <Badge variant={item.enabled ? "accent" : "secondary"}>
                          {item.enabled ? t("admin.friends.filterEnabled") : t("admin.friends.filterDisabled")}
                        </Badge>
                      </td>
                      <td className="hidden px-3 py-2 font-mono text-xs lg:table-cell">{item.sort_order}</td>
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => { setForm(toForm(item)); setFormError(null); }} aria-label={t("admin.friends.edit")}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setDelTarget(item)} aria-label={t("admin.friends.delete")}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-end gap-2 text-sm">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => listQuery.setValue("page", String(Math.max(1, page - 1)))}
              >
                {t("admin.friends.prev")}
              </Button>
              <span className="tabular-nums text-muted-foreground">{page} / {totalPages}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => listQuery.setValue("page", String(Math.min(totalPages, page + 1)))}
              >
                {t("admin.friends.next")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      {/* P2：删除改为输入对象名确认 */}
      <DangerConfirm
        open={!!delTarget}
        onOpenChange={(next) => {
          if (!next) setDelTarget(null);
        }}
        title={t("admin.friends.deleteConfirm")}
        phrase={delTarget?.name_zh ?? ""}
        confirmLabel={t("admin.friends.delete")}
        busy={delBusy}
        onConfirm={() => {
          if (delTarget) return runDelete(delTarget);
        }}
      />
    </div>
  );
}
