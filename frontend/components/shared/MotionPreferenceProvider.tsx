"use client";

import { MotionConfig } from "framer-motion";
import { useEffect, useState } from "react";
import { MOTION_PREF_EVENT } from "@/lib/displayPrefs";

/**
 * 全站减弱动画 Provider。
 *
 * CSS 侧由 html.reduce-motion 停掉 transition/animation；
 * Framer Motion 的 JS 动画无法被 CSS 覆盖，因此这里把用户偏好接入 MotionConfig：
 * - 用户开启「减弱动画效果」→ reducedMotion="always"
 * - 未开启 → reducedMotion="user"，仍尊重系统级 prefers-reduced-motion
 */
export function MotionPreferenceProvider({ children }: { children: React.ReactNode }) {
  const [reduced, setReduced] = useState(() => {
    if (typeof document === "undefined") return false;
    return (
      document.documentElement.dataset.reduceMotion === "1" ||
      document.documentElement.classList.contains("reduce-motion")
    );
  });

  useEffect(() => {
    const sync = () => {
      setReduced(
        document.documentElement.dataset.reduceMotion === "1" ||
          document.documentElement.classList.contains("reduce-motion")
      );
    };
    sync();
    window.addEventListener(MOTION_PREF_EVENT, sync);
    return () => window.removeEventListener(MOTION_PREF_EVENT, sync);
  }, []);

  return (
    <MotionConfig reducedMotion={reduced ? "always" : "user"}>{children}</MotionConfig>
  );
}
