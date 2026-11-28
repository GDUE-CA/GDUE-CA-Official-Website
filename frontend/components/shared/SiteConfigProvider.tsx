"use client";

import { createContext, useContext } from "react";
import { EMPTY_SITE_CONFIG } from "@/lib/api/site";
import type { SiteConfig } from "@/types/api";

const SiteConfigContext = createContext<SiteConfig>(EMPTY_SITE_CONFIG);

/** 把服务端读到的站点内容注入导航 / 页脚等客户端组件，避免重复请求。 */
export function SiteConfigProvider({
  value,
  children,
}: {
  value: SiteConfig;
  children: React.ReactNode;
}) {
  return <SiteConfigContext.Provider value={value}>{children}</SiteConfigContext.Provider>;
}

export function useSiteConfig() {
  return useContext(SiteConfigContext);
}
