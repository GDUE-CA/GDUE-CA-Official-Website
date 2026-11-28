/**
 * Friends API - 对应后端 app/api/friends.py（新壳）
 *
 * 公开接口只返回 enabled=true 的友链；管理接口支持完整 CRUD。
 */
import { apiFetch } from "./client";
import type {
  FriendLink,
  FriendLinkCreate,
  FriendLinkUpdate,
  Paginated,
} from "@/types/api";

/** 公开：启用中的友链（campus 在前、community 在后，按 sort_order/id） */
export function listPublicFriends() {
  return apiFetch<{ total: number; items: FriendLink[] }>("/api/friends");
}

/** 管理：友链分页列表（q / enabled / category 筛选） */
export function adminListFriends(
  params: { q?: string; enabled?: boolean; category?: string; page?: number; page_size?: number } = {}
) {
  const qs = new URLSearchParams();
  if (params.q) qs.set("q", params.q);
  if (params.enabled !== undefined) qs.set("enabled", String(params.enabled));
  if (params.category) qs.set("category", params.category);
  if (params.page) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  const query = qs.toString();
  return apiFetch<Paginated<FriendLink>>(
    `/api/admin/friends${query ? `?${query}` : ""}`,
    { withAuth: true }
  );
}

export function adminCreateFriend(payload: FriendLinkCreate) {
  return apiFetch<FriendLink>("/api/admin/friends", {
    method: "POST",
    withAuth: true,
    body: JSON.stringify(payload),
  });
}

export function adminUpdateFriend(id: number, payload: FriendLinkUpdate) {
  return apiFetch<FriendLink>(`/api/admin/friends/${id}`, {
    method: "PUT",
    withAuth: true,
    body: JSON.stringify(payload),
  });
}

export function adminDeleteFriend(id: number) {
  return apiFetch<{ id: number }>(`/api/admin/friends/${id}`, {
    method: "DELETE",
    withAuth: true,
  });
}
