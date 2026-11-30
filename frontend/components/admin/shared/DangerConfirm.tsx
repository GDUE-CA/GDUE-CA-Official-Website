"use client";

/**
 * DangerConfirm —— 后台危险操作二次确认（P2）
 *
 * 删除 / 清空 / 重置 / 封禁这类不可逆操作，不再靠一次 window.confirm 蒙混过关：
 * 弹窗里要求用户把「对象名」或固定短语原样敲进输入框，敲对了确认按钮才可点。
 *
 * 用法：
 *   <DangerConfirm
 *     open={open}
 *     onOpenChange={setOpen}
 *     title="清空回收站"
 *     description="回收站内 12 条记录将被永久删除，无法恢复。"
 *     phrase="清空回收站"
 *     confirmLabel="永久删除"
 *     onConfirm={async () => { await clearRecycleBin(); }}
 *   />
 */
import { useState } from "react";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface DangerConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** 必须原样输入的短语（通常是对象名，如用户名 / 活动标题） */
  phrase: string;
  /** 确认按钮文案，缺省用 admin.danger.confirm */
  confirmLabel?: React.ReactNode;
  /** 确认后执行；抛错时弹窗保持打开，由调用方提示 */
  onConfirm: () => void | Promise<void>;
  /** 执行中（禁用按钮、显示 loading 文案） */
  busy?: boolean;
}

export function DangerConfirm({
  open,
  onOpenChange,
  title,
  description,
  phrase,
  confirmLabel,
  onConfirm,
  busy = false,
}: DangerConfirmProps) {
  const { t } = useI18n();
  const [value, setValue] = useState("");

  const matches = value.trim() === phrase.trim();

  /** 关闭时清空输入，下次打开回到空白 */
  function handleOpenChange(next: boolean) {
    if (!next) setValue("");
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="text-destructive">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {t("admin.danger.hint").replace("{phrase}", phrase)}
          </p>
          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={phrase}
            autoFocus
            aria-label={t("admin.danger.hint").replace("{phrase}", phrase)}
            className="font-mono"
          />
          {value.trim().length > 0 && !matches && (
            <p className="text-xs text-destructive">{t("admin.danger.mismatch")}</p>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={!matches || busy}
            onClick={() => {
              void onConfirm();
            }}
          >
            {confirmLabel ?? t("admin.danger.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
