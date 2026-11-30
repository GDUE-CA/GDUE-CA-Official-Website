"use client";

/**
 * 活动分类标签管理：新增、编辑、启停、删除。
 *
 * 分类不预置种子；前台「全部活动」由页面固定渲染，其余胶囊完全来自本页数据。
 */
import { useEffect, useState } from "react";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  adminCreateActivityCategory,
  adminDeleteActivityCategory,
  adminListActivityCategories,
  adminUpdateActivityCategory,
} from "@/lib/api/activity-categories";
import type { ActivityCategory } from "@/types/api";
import Plus from "@/assets/icons/action/plus.svg";
import Pencil from "@/assets/icons/action/pencil.svg";
import Trash2 from "@/assets/icons/action/trash-2.svg";

const EMPTY_FORM = {
  slug: "",
  name_zh: "",
  name_en: "",
  sort_order: "0",
};

type FormState = typeof EMPTY_FORM;

export function ActivityCategoryManager() {
  const { t } = useI18n();
  const [items, setItems] = useState<ActivityCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [notice, setNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  async function refresh() {
    setLoading(true);
    try {
      const result = await adminListActivityCategories();
      setItems(result.items);
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : t("admin.activityCategories.loadFailed") });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let alive = true;
    adminListActivityCategories()
      .then((result) => {
        if (alive) setItems(result.items);
      })
      .catch((error) => {
        if (alive) {
          setNotice({
            type: "error",
            text: error instanceof Error ? error.message : t("admin.activityCategories.loadFailed"),
          });
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  function startEdit(item: ActivityCategory) {
    setEditingId(item.id);
    setForm({
      slug: item.slug,
      name_zh: item.name_zh,
      name_en: item.name_en,
      sort_order: String(item.sort_order),
    });
    setNotice(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.slug.trim() || !form.name_zh.trim() || !form.name_en.trim()) {
      setNotice({ type: "error", text: t("admin.activityCategories.required") });
      return;
    }
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(form.slug.trim())) {
      setNotice({ type: "error", text: t("admin.activityCategories.slugHint") });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const payload = {
        slug: form.slug.trim(),
        name_zh: form.name_zh.trim(),
        name_en: form.name_en.trim(),
        sort_order: Math.max(0, Number(form.sort_order) || 0),
        enabled: true,
      };
      if (editingId !== null) {
        await adminUpdateActivityCategory(editingId, payload);
        setNotice({ type: "ok", text: t("admin.activityCategories.updated") });
      } else {
        await adminCreateActivityCategory(payload);
        setNotice({ type: "ok", text: t("admin.activityCategories.created") });
      }
      resetForm();
      await refresh();
    } catch (error) {
      setNotice({
        type: "error",
        text: error instanceof Error ? error.message : t("admin.activityCategories.saveFailed"),
      });
    } finally {
      setSaving(false);
    }
  }

  async function toggle(item: ActivityCategory) {
    try {
      await adminUpdateActivityCategory(item.id, { enabled: !item.enabled });
      await refresh();
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : t("admin.activityCategories.saveFailed") });
    }
  }

  const [delTarget, setDelTarget] = useState<ActivityCategory | null>(null);
  const [delBusy, setDelBusy] = useState(false);

  async function runRemove(item: ActivityCategory) {
    setDelBusy(true);
    try {
      await adminDeleteActivityCategory(item.id);
      setNotice({ type: "ok", text: t("admin.activityCategories.deleted") });
      await refresh();
      setDelTarget(null);
    } catch (error) {
      setNotice({ type: "error", text: error instanceof Error ? error.message : t("admin.activityCategories.deleteFailed") });
    } finally {
      setDelBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">{t("admin.activityCategories.title")}</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          {t("admin.activityCategories.desc")}
        </p>
      </header>

      {notice && (
        <div
          className={
            notice.type === "ok"
              ? "rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300"
              : "rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          }
        >
          {notice.text}
        </div>
      )}

      <form onSubmit={handleSubmit} className="glass-panel space-y-4 p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">
            {editingId !== null ? t("admin.activityCategories.edit") : t("admin.activityCategories.add")}
          </h2>
          {editingId !== null && (
            <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
              {t("admin.activityCategories.cancel")}
            </Button>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="categorySlug">{t("admin.activityCategories.slug")}</Label>
            <Input
              id="categorySlug"
              value={form.slug}
              placeholder="workshop"
              onChange={(e) => setForm({ ...form, slug: e.target.value })}
              disabled={editingId !== null}
            />
            <p className="text-xs text-muted-foreground">{t("admin.activityCategories.slugHint")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="categoryNameZh">{t("admin.activityCategories.nameZh")}</Label>
            <Input
              id="categoryNameZh"
              value={form.name_zh}
              placeholder="技术工作坊"
              onChange={(e) => setForm({ ...form, name_zh: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="categoryNameEn">{t("admin.activityCategories.nameEn")}</Label>
            <Input
              id="categoryNameEn"
              value={form.name_en}
              placeholder="Workshop"
              onChange={(e) => setForm({ ...form, name_en: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="categorySort">{t("admin.activityCategories.sortOrder")}</Label>
            <Input
              id="categorySort"
              type="number"
              min={0}
              max={9999}
              value={form.sort_order}
              onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
            />
          </div>
        </div>

        <Button type="submit" disabled={saving}>
          <Plus className="h-4 w-4" />
          {editingId !== null ? t("admin.activityCategories.save") : t("admin.activityCategories.add")}
        </Button>
      </form>

      <div className="glass-panel overflow-hidden">
        {loading ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            {t("common.loading")}
          </div>
        ) : items.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            {t("admin.activityCategories.empty")}
          </div>
        ) : (
          <ul className="divide-y divide-border/60">
            {items.map((item) => (
              <li key={item.id} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{item.name_zh}</span>
                    <span className="text-sm text-muted-foreground">{item.name_en}</span>
                    <Badge variant={item.enabled ? "outline" : "secondary"}>
                      {item.enabled ? t("admin.activityCategories.enabled") : t("admin.activityCategories.disabled")}
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    {item.slug} · sort {item.sort_order}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => toggle(item)}>
                    {item.enabled ? t("admin.activityCategories.disable") : t("admin.activityCategories.enable")}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => startEdit(item)}>
                    <Pencil className="h-4 w-4" />
                    {t("admin.activityCategories.edit")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setDelTarget(item)}>
                    <Trash2 className="h-4 w-4" />
                    {t("admin.activityCategories.delete")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {/* P2：删除改为输入对象名确认 */}
      <DangerConfirm
        open={!!delTarget}
        onOpenChange={(next) => {
          if (!next) setDelTarget(null);
        }}
        title={t("admin.activityCategories.deleteConfirm", { name: delTarget?.name_zh ?? "" })}
        phrase={delTarget?.name_zh ?? ""}
        confirmLabel={t("admin.activityCategories.delete")}
        busy={delBusy}
        onConfirm={() => {
          if (delTarget) return runRemove(delTarget);
        }}
      />
    </div>
  );
}
