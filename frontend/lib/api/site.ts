/**
 * Site content API - 对应后端 app/api/site.py
 *
 * 品牌 / 页脚 / 联系方式 / 关于页等可运营内容统一从后台读取，前端不再硬编码。
 * 公开接口禁用缓存：后台保存后重新进入页面即可看到新值，不受 60s 缓存影响。
 */
import { apiFetch } from "./client";
import type { SiteConfig } from "@/types/api";

/** 默认空配置：仅用于后端不可用时的结构兜底，不承载业务文案。 */
export const EMPTY_SITE_CONFIG: SiteConfig = {
  brand: {
    name: {},
    short_name: "GDUECA",
    tagline: {},
    description: {},
    parent_organization: {},
    logo_text: ">_",
    logo_url: null,
    repo_url: "",
  },
  footer: {
    description: {},
    email: "",
    address: {},
    github: { label: "", url: "" },
    qq: { label: "", url: "" },
    wechat: { label: "", url: "" },
    copyright: {},
    note: {},
    icp: "",
  },
  about: {
    timeline: [],
    departments: [],
    teachers: [],
    honors: [],
    honors_title: {},
    honors_subtitle: {},
  },
};

export function fetchSiteConfig(): Promise<SiteConfig> {
  return apiFetch<{ data: SiteConfig; updated_at?: string | null }>("/api/site-config", {
    cache: "no-store",
  }).then((res) => ({ ...res.data, updated_at: res.updated_at }));
}

export function adminGetSiteConfig(): Promise<SiteConfig> {
  return apiFetch<{ data: SiteConfig; updated_at?: string | null }>("/api/admin/site-config", {
    withAuth: true,
  }).then((res) => ({ ...res.data, updated_at: res.updated_at }));
}

export function adminUpdateSiteConfig(data: SiteConfig): Promise<SiteConfig> {
  return apiFetch<{ data: SiteConfig; updated_at?: string | null }>("/api/admin/site-config", {
    method: "PUT",
    withAuth: true,
    body: JSON.stringify({ data }),
  }).then((res) => ({ ...res.data, updated_at: res.updated_at }));
}

export function adminResetSiteConfig(): Promise<SiteConfig> {
  return apiFetch<{ data: SiteConfig; updated_at?: string | null }>("/api/admin/site-config/reset", {
    method: "POST",
    withAuth: true,
  }).then((res) => ({ ...res.data, updated_at: res.updated_at }));
}
