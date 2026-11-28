/**
 * 活动分类标签 API。
 *
 * 前台只读启用项；后台 CRUD 复用 activities 权限。
 */
import { apiFetch } from "./client";
import type {
  ActivityCategory,
  ActivityCategoryCreate,
  ActivityCategoryUpdate,
} from "@/types/api";

export function listPublicActivityCategories() {
  return apiFetch<{ total: number; items: ActivityCategory[] }>("/api/activity-categories");
}

export function adminListActivityCategories() {
  return apiFetch<{ total: number; items: ActivityCategory[] }>(
    "/api/admin/activity-categories",
    { withAuth: true }
  );
}

export function adminCreateActivityCategory(payload: ActivityCategoryCreate) {
  return apiFetch<ActivityCategory>("/api/admin/activity-categories", {
    method: "POST",
    withAuth: true,
    body: JSON.stringify(payload),
  });
}

export function adminUpdateActivityCategory(id: number, payload: ActivityCategoryUpdate) {
  return apiFetch<ActivityCategory>(`/api/admin/activity-categories/${id}`, {
    method: "PUT",
    withAuth: true,
    body: JSON.stringify(payload),
  });
}

export function adminDeleteActivityCategory(id: number) {
  return apiFetch<{ id: number }>(`/api/admin/activity-categories/${id}`, {
    method: "DELETE",
    withAuth: true,
  });
}
