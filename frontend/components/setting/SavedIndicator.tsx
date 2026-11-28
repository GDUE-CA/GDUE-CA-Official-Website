"use client";

/**
 * SavedIndicator —— 设置页「已保存」轻提示
 *
 * 与 /admin 设置页一致：保存成功后不弹 Toast、不跳转，只在页面头部短暂显示对勾文案，
 * 2.5s 后自动消失；失败则走行内错误提示。用于即时保存型设置页（隐私/通知/外观）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Check from "@/assets/icons/action/check.svg";
import { useI18n } from "@/i18n/provider";

/** 保存成功闪一下的状态机（自动清理定时器，避免卸载后 setState） */
export function useSavedFlash(ms = 2500) {
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flash = useCallback(() => {
    setSaved(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(false), ms);
  }, [ms]);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return { saved, flash };
}

export function SavedIndicator({ show }: { show: boolean }) {
  const { t } = useI18n();
  if (!show) return null;
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-600 dark:text-emerald-400"
    >
      <Check className="h-3.5 w-3.5" />
      {t("setting.saved")}
    </span>
  );
}
