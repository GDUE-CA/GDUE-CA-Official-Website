"use client";

/**
 * 内容块编辑器（Markdown 正文）
 *
 * - 挂载时按 key 拉取内容块预填；body_md 为空时提示先保存一次
 * - 保存走 upsert（首次写入即创建）；展示最近更新时间
 */
import { useEffect, useState } from "react";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import Save from "@/assets/icons/action/save.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import { getContentBlock, upsertContentBlock } from "@/lib/api/content";
import { useServerFieldErrors } from "@/lib/hooks/useServerFieldErrors";
import { FieldError } from "@/components/ui/field-error";

/** 后端请求体字段名（data-field 对位，与 1001 data.errors[].field 一致） */
type ContentBlockField =
  | "title" | "body_md";

export function ContentBlockEditor({ ck }: { ck: string }) {
  const { t } = useI18n();

  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isEmpty, setIsEmpty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldErrors = useServerFieldErrors<ContentBlockField>({ fallback: t("common.saveFailed") });
  const fe = fieldErrors.errors;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const block = await getContentBlock(ck);
        if (cancelled) return;
        setTitle(block.title ?? "");
        setBody(block.body_md ?? "");
        setUpdatedAt(block.updated_at);
        setIsEmpty(!block.body_md);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Load failed");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ck]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const block = await upsertContentBlock(ck, {
        title: title.trim(),
        body_md: body,
      });
      setUpdatedAt(block.updated_at);
      setIsEmpty(!block.body_md);
      setSaved(true);
    } catch (e) {
      setError(fieldErrors.capture(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <CardTitle className="text-base flex items-center gap-2">
            <Save className="h-4 w-4" />
            {t("admin.content.bodyLabel")}
          </CardTitle>
          {updatedAt && (
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              {t("admin.content.updatedAt")}:
              <FormattedUserActionTime utcIso={updatedAt} />
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent {...fieldErrors.rootProps} className="space-y-4">
        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border/60 p-3">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="h-16 w-full" />
              </div>
            ))}
          </div>
        ) : (
          <>
            {isEmpty && (
              <p className="text-sm text-amber-600 bg-amber-500/10 px-3 py-2 rounded-md">
                {t("admin.content.empty")}
              </p>
            )}
            <div className="space-y-2" data-field="title">
              <Label htmlFor="cb-title">{t("admin.content.titleLabel")}</Label>
              <Input
                id="cb-title"
                aria-invalid={!!fe.title}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <FieldError>{fe.title}</FieldError>
            </div>
            <div className="space-y-2" data-field="body_md">
              <Label htmlFor="cb-body">{t("admin.content.bodyLabel")}</Label>
              <Textarea
                id="cb-body"
                aria-invalid={!!fe.body_md}
                rows={16}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="font-mono text-sm"
              />
              <FieldError>{fe.body_md}</FieldError>
            </div>
            {saved && (
              <p className="text-sm text-emerald-600 bg-emerald-500/10 px-3 py-2 rounded-md">
                {t("admin.content.saved")}
              </p>
            )}
            {error && (
              <p className="text-sm text-destructive bg-destructive/10 px-3 py-2 rounded-md">
                {error}
              </p>
            )}
            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
              {t("admin.content.saveBtn")}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
