/**
 * 浮动批量操作栏：有选中项时显示在右下角，三类审核业务共用同一交互规范
 */
import type { IconComponent } from "@/types/icons";
import { Button } from "@/components/ui/button";

export type BatchAction = {
  key: string;
  label: string;
  icon: IconComponent;
  onClick: () => void;
  variant?: "default" | "outline" | "destructive";
};

/**
 * 批量操作栏（HIG 响应式）
 * - 桌面：右下角浮动胶囊栏
 * - 移动：贴底全宽操作栏（带 safe-area 内边距），按钮等分，可横向滑动不挤压
 */
export function BatchBar({
  countLabel,
  loading,
  actions,
  cancelLabel,
  onCancel,
}: {
  countLabel: string;
  loading?: boolean;
  actions: BatchAction[];
  cancelLabel: string;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-background/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_-16px_rgba(0,0,0,0.35)] backdrop-blur md:inset-x-auto md:bottom-6 md:right-6 md:rounded-xl md:border md:px-3 md:py-3 md:pb-3 md:shadow-lg"
    >
      <div className="flex items-center gap-3 md:block">
        <div className="flex shrink-0 items-center md:mb-0">
          <span className="whitespace-nowrap text-[13px] font-medium text-foreground md:text-sm md:font-normal md:text-muted-foreground">
            {countLabel}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto md:flex-none md:overflow-visible">
          {actions.map((a) => (
            <Button
              key={a.key}
              size="sm"
              variant={a.variant ?? "default"}
              onClick={a.onClick}
              disabled={loading}
              className="h-10 shrink-0 md:h-8"
            >
              <a.icon className="mr-1 h-4 w-4" />
              {a.label}
            </Button>
          ))}
          <Button
            size="sm"
            variant="ghost"
            onClick={onCancel}
            disabled={loading}
            className="h-10 shrink-0 md:h-8"
          >
            {cancelLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
