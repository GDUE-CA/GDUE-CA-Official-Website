"use client";

/**
 * ConfirmDialog —— 后台「轻量二次确认」弹窗（P2）
 *
 * 与 DangerConfirm 的分工：
 * - DangerConfirm：不可逆 / 影响面大（删库、清空、重置），要求逐字输入对象名解锁；
 * - ConfirmDialog：可回滚或影响面可控（批量改状态、重算统计、屏蔽评论），只需要
 *   一次「看清了再点确认」，不逼用户敲字。
 *
 * 为什么不用 window.confirm：原生弹窗无法样式化、无法显示富信息、移动端样式失控，
 * 且会阻塞主线程（弹出的瞬间后台轮询/推送全部停摆），所以后台一律走组件化确认。
 *
 * 用法：
 *   <ConfirmDialog
 *     open={pending !== null}
 *     onOpenChange={(o) => { if (!o) setPending(null); }}
 *     title="批量通过 3 条报名？"
 *     description="通过后将立即生效，可在详情中单独撤回。"
 *     confirmLabel="批量通过"
 *     onConfirm={runBatch}
 *     busy={batchLoading}
 *   />
 */
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 主问句，例如「确定批量通过 3 条报名？」 */
  title: React.ReactNode;
  /** 补充说明：后果、可否撤回、影响范围 */
  description?: React.ReactNode;
  /** 确认按钮文案，缺省用 common.confirm */
  confirmLabel?: React.ReactNode;
  /** 按钮色调：danger 用于删除类，default 用于状态变更类 */
  tone?: "default" | "danger";
  /** 确认后执行；抛错时弹窗保持打开，由调用方提示 */
  onConfirm: () => void | Promise<void>;
  /** 执行中（禁用按钮） */
  busy?: boolean;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  tone = "default",
  onConfirm,
  busy = false,
}: ConfirmDialogProps) {
  const { t } = useI18n();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className={tone === "danger" ? "text-destructive" : undefined}>
            {title}
          </DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant={tone === "danger" ? "destructive" : "default"}
            disabled={busy}
            onClick={() => {
              void onConfirm();
            }}
          >
            {confirmLabel ?? t("common.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
