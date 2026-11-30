/**
 * 网页 AI 桌宠 API。
 *
 * 常规请求走 apiFetch（自动 Cookie / CSRF / 统一错误壳）；
 * 聊天走 secureFetch + 手写 SSE 解析，因为 apiFetch 会把响应当 JSON 读完。
 */
import { apiFetch, ApiError, secureFetch } from "@/lib/api/client";

export type PetCharacter = {
  key: string;
  name: string;
  model: string;
  accent: string;
  avatar: string;
  tagline: string;
};

export type Pet = {
  id: number;
  character_key: string;
  display_name: string | null;
  position_x: number;
  position_y: number;
  order_index: number;
  auto_walk: boolean;
  collapsed: boolean;
  hidden: boolean;
  anger: number;
  affinity: number;
  warnings: number;
  created_at?: string | null;
};

export type Quota = {
  unlimited: boolean;
  requests_used: number;
  requests_limit: number;
  tokens_used: number;
  tokens_limit: number;
  reset_at: string;
};

export type PetAppearance = {
  roam: "calm" | "free" | "off";
  scale: number;
  auto_walk: boolean;
  figure_options: string[];
  default_figure: string;
  outfit_options: string[];
  scheme_options: string[];
  default_scheme: string;
  default_outfits: Record<string, string>;
  max_pets: number;
};

export type PetBootstrap = {
  enabled: boolean;
  guest: boolean;
  user: {
    id: string;
    username: string | null;
    display_name: string | null;
    role: string;
    club_position: string | null;
    unlimited: boolean;
  } | null;
  pets: Pet[];
  characters: PetCharacter[];
  quota: Quota | null;
  quota_policy: Record<string, string | number>;
  feature: { max_pets: number; mobile_max_pets: number };
  appearance?: PetAppearance;
  site: {
    announcement?: { id: number; title: string } | null;
    activity?: { id: number; title: string } | null;
  };
};

export type PetMemory = {
  id: number;
  pet_id: number;
  character_key: string;
  kind: string;
  content: string;
  importance: number;
  created_at?: string | null;
};

export type PetMessageImage = {
  name: string;
  mime: string;
  base64: string;
  width?: number;
  height?: number;
};

export type PetMessage = {
  id: number;
  role: "user" | "assistant" | "system";
  content: string;
  token_count: number;
  safety: string;
  deleted_by_user: boolean;
  created_at?: string | null;
  /** 后端落库的缩略图；刷新/切换会话后仍显示。 */
  images?: PetMessageImage[] | null;
  /** 仅本地乐观消息用来预览刚发出的图片。 */
  local_images?: { name: string; mime: string; base64: string }[];
};

export type PetConversation = {
  id: number;
  pet_id: number;
  character_key: string;
  title: string;
  created_at?: string | null;
  updated_at?: string | null;
};

export type Notebook = {
  pet_id: number;
  character_key: string;
  first_met: string | null;
  days: number;
  minutes: number;
  rounds: number;
  pats: number;
  pokes: number;
  angry: number;
  affinity: number;
  level: string;
  milestones: { key: string; label: string; achieved_at: string | null }[];
  friendships: {
    pet_a_id: number;
    pet_b_id: number;
    label: string;
    hearts: number;
    points: number;
  }[];
};

export async function fetchPetBootstrap(): Promise<PetBootstrap> {
  return apiFetch<PetBootstrap>("/api/pet/bootstrap");
}

export async function createPet(characterKey: string): Promise<Pet> {
  return apiFetch<Pet>("/api/pet/pets", {
    method: "POST",
    body: JSON.stringify({ character_key: characterKey }),
  });
}

export async function updatePet(
  petId: number,
  patch: Partial<Pick<Pet, "character_key" | "display_name" | "position_x" | "position_y" | "auto_walk" | "collapsed" | "hidden" | "order_index">>,
): Promise<Pet> {
  return apiFetch<Pet>(`/api/pet/pets/${petId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function patPet(petId: number, action: "pat" | "apologize" = "pat") {
  return apiFetch<{
    pet: Pet;
    line: string;
    character: string;
    anger: number;
    affinity: number;
  }>(`/api/pet/pets/${petId}/pat?action=${action}`, { method: "POST" });
}

export async function fetchNotebook(petId: number): Promise<Notebook> {
  return apiFetch<Notebook>(`/api/pet/notebook?pet_id=${petId}`);
}

export async function fetchMemories(petId: number): Promise<PetMemory[]> {
  return apiFetch<PetMemory[]>(`/api/pet/memory?pet_id=${petId}`);
}

export async function addMemory(petId: number, content: string): Promise<PetMemory> {
  return apiFetch<PetMemory>("/api/pet/memory", {
    method: "POST",
    body: JSON.stringify({ pet_id: petId, content, kind: "favorite", importance: 4 }),
  });
}

export async function updateMemory(memoryId: number, content: string): Promise<PetMemory> {
  return apiFetch<PetMemory>(`/api/pet/memory/${memoryId}`, {
    method: "PATCH",
    body: JSON.stringify({ content }),
  });
}

export async function deleteMemory(memoryId: number): Promise<void> {
  await apiFetch<{ deleted: number }>(`/api/pet/memory/${memoryId}`, { method: "DELETE" });
}

export async function fetchConversations(petId: number): Promise<PetConversation[]> {
  return apiFetch<PetConversation[]>(`/api/pet/conversations?pet_id=${petId}`);
}

export async function fetchMessages(conversationId: number): Promise<PetMessage[]> {
  return apiFetch<PetMessage[]>(`/api/pet/conversations/${conversationId}/messages`);
}

export async function newConversation(petId: number): Promise<PetConversation> {
  return apiFetch<PetConversation>(`/api/pet/conversations?pet_id=${petId}`, { method: "POST" });
}

export async function hideConversation(conversationId: number) {
  return apiFetch<{ hidden: number }>(`/api/pet/conversations/${conversationId}`, {
    method: "DELETE",
  });
}

export type PetAsk = {
  type: "ask";
  question: string;
  options: string[];
};

export type PetConfirm = {
  type: "confirm";
  question: string;
  label: string;
  path: string;
};

export type ChatHandlers = {
  onDelta: (text: string) => void;
  onMeta?: (data: Record<string, unknown>) => void;
  onDone?: (data: Record<string, unknown>) => void;
};

/** 与后端 PetImageIn 对齐；base64 不含 data URL 前缀。 */
export type PetImageInput = {
  name: string;
  mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  base64: string;
  width: number;
  height: number;
};

function parseSseBlock(block: string): { event: string; data: string } | null {
  let event = "message";
  const data: string[] = [];
  for (const rawLine of block.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return null;
  return { event, data: data.join("\n") };
}

async function errorText(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  if (body && typeof body === "object") {
    const msg = (body as { message?: unknown }).message;
    if (typeof msg === "string") return msg;
    if (msg && typeof msg === "object" && typeof (msg as { key?: unknown }).key === "string") {
      return (msg as { key: string }).key;
    }
    const detail = (body as { detail?: unknown }).detail;
    if (typeof detail === "string") return detail;
  }
  if (res.status === 401) return "登录后才能和宠物聊天";
  if (res.status === 429) return "今天的额度用完了，明天再来吧";
  return `请求失败（${res.status}）`;
}

export async function streamPetChat(
  payload: {
    pet_id: number;
    conversation_id?: number | null;
    content: string;
    images?: PetImageInput[];
    force?: boolean;
    confirm_contacts?: boolean;
    pathname?: string;
    page_title?: string;
    persona?: "gentle" | "lively" | "deadpan";
    figure?: "big-fish" | "claude";
  },
  handlers: ChatHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const res = await secureFetch("/api/pet/chat?stream=true", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok || !res.body) throw new ApiError(res.status, null, await errorText(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const parsed = parseSseBlock(block);
      if (!parsed) continue;
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(parsed.data) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (parsed.event === "delta") {
        const text = data.text;
        if (typeof text === "string") handlers.onDelta(text);
      } else if (parsed.event === "meta") {
        handlers.onMeta?.(data);
      } else if (parsed.event === "done") {
        handlers.onDone?.(data);
      }
    }
  }
}

export async function chatFallback(
  payload: {
    pet_id: number;
    conversation_id?: number | null;
    content: string;
    images?: PetImageInput[];
    force?: boolean;
    pathname?: string;
    page_title?: string;
    persona?: "gentle" | "lively" | "deadpan";
    figure?: "big-fish" | "claude";
  },
) {
  return apiFetch<{
    reply: string;
    message_id: number | null;
    tools?: string[];
    ask?: PetAsk | null;
    confirm?: PetConfirm | null;
    pet: Pet;
    quota: Quota;
    mock?: boolean;
  }>("/api/pet/chat?stream=false", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/* ---------- 管理端 ---------- */
export type PetAdminSettings = {
  roam: "calm" | "free" | "off";
  scale: number;
  auto_walk: boolean;
  figure_options: string[];
  default_figure: string;
  outfit_options: string[];
  scheme_options: string[];
  default_scheme: string;
  default_outfits: Record<string, string>;
  system_prompt: string;
  max_pets: number;
  model_name: string;
  model_base_url: string;
};

export type PetAdminSettingsResponse = {
  settings: PetAdminSettings;
  characters: PetCharacter[];
  model: { name: string; base_url: string; api_key_configured: boolean; live: boolean };
  limits: {
    daily_requests: number;
    daily_tokens: number;
    global_daily_tokens: number;
    retention_days: number;
  };
  desktop_only: string[];
};

export async function adminPetSettings() {
  return apiFetch<PetAdminSettingsResponse>("/api/admin/pet/settings");
}

export async function adminUpdatePetSettings(patch: Partial<PetAdminSettings>) {
  return apiFetch<{ settings: PetAdminSettings }>("/api/admin/pet/settings", {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export type PetWarningRow = {
  id: number;
  user_id: number;
  username: string | null;
  pet_id: number;
  character_key: string | null;
  reason: string;
  severity: number;
  detail: string;
  created_at: string;
};

export type PetMessageRow = {
  id: number;
  user_id: number;
  username: string | null;
  conversation_id: number;
  role: "user" | "assistant" | "system";
  content: string;
  token_count: number;
  safety: string;
  deleted_by_user: boolean;
  created_at: string;
};

export type McpCredential = {
  id: number;
  label: string;
  scopes: string[];
  rate_limit_per_min: number;
  revoked: boolean;
  created_at: string;
  token?: string;
};

export async function adminPetWarnings(limit = 50) {
  return apiFetch<PetWarningRow[]>(`/api/admin/pet/warnings?limit=${limit}`);
}

export async function adminPetMessages(limit = 50, includeDeleted = true) {
  return apiFetch<PetMessageRow[]>(`/api/admin/pet/messages?limit=${limit}&include_deleted=${includeDeleted}`);
}

export async function adminBanPetUser(userId: number, days: number, reason: string) {
  return apiFetch<{ user_id: number; until: string; reason: string }>(`/api/admin/pet/users/${userId}/ban`, {
    method: "POST",
    body: JSON.stringify({ days, reason }),
  });
}

export async function adminUnbanPetUser(userId: number) {
  return apiFetch<{ user_id: number; unbanned: boolean }>(`/api/admin/pet/users/${userId}/ban`, {
    method: "DELETE",
  });
}

export async function adminMcpCredentials() {
  return apiFetch<McpCredential[]>("/api/admin/pet/mcp/credentials");
}

export async function adminCreateMcpCredential(payload: {
  label: string;
  rate_limit_per_min: number;
  scopes: string[];
}) {
  return apiFetch<McpCredential>("/api/admin/pet/mcp/credentials", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function adminRevokeMcpCredential(id: number) {
  return apiFetch<{ revoked: number }>(`/api/admin/pet/mcp/credentials/${id}`, {
    method: "DELETE",
  });
}
