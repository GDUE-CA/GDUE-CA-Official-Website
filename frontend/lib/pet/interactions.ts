/**
 * 网页桌宠的本地交互偏好。
 *
 * 这些是「人怎么用它」的偏好，不进账号同步，也不影响后端人设：
 * - 悬浮按钮默认照 Coopanion 只放「聊天 / 语音」，最多 6 个；
 * - 声音、双击聊天、漫游模式同样先存 localStorage，刷新后还在。
 */

export type PetHoverAction =
  | "chat"
  | "voice"
  | "pat"
  | "settings"
  | "notebook"
  | "friends"
  | "quota"
  | "roam"
  | "sound"
  | "theme"
  | "size"
  | "fade"
  | "dress"
  | "hide";

export type PetRoamMode = "off" | "calm" | "free";

export const PET_HOVER_ACTIONS: PetHoverAction[] = [
  "chat",
  "voice",
  "pat",
  "settings",
  "notebook",
  "friends",
  "quota",
  "roam",
  "sound",
  "theme",
  "size",
  "fade",
  "dress",
  "hide",
];

/** Coopanion 的默认悬浮按钮就是这两个；其余动作从右键菜单/设置里加。 */
export const DEFAULT_HOVER_ACTIONS: PetHoverAction[] = ["chat", "voice"];
export const MAX_HOVER_ACTIONS = 6;

const HOVER_KEY = "gdueca:pet:hover-actions";
const SOUND_KEY = "gdueca:pet:sound";
const DOUBLE_CLICK_KEY = "gdueca:pet:double-click-chat";
const ROAM_KEY = "gdueca:pet:roam";
const TTS_KEY = "gdueca:pet:tts";
const SCALE_KEY = "gdueca:pet:scale";
const FADE_KEY = "gdueca:pet:fade";

function isHoverAction(value: unknown): value is PetHoverAction {
  return typeof value === "string" && (PET_HOVER_ACTIONS as string[]).includes(value);
}

export function readHoverActions(): PetHoverAction[] {
  if (typeof window === "undefined") return [...DEFAULT_HOVER_ACTIONS];
  try {
    const raw = window.localStorage.getItem(HOVER_KEY);
    if (raw === null) return [...DEFAULT_HOVER_ACTIONS];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_HOVER_ACTIONS];
    const next = parsed.filter(isHoverAction).filter((item, index, list) => list.indexOf(item) === index);
    return next.slice(0, MAX_HOVER_ACTIONS);
  } catch {
    return [...DEFAULT_HOVER_ACTIONS];
  }
}

export function writeHoverActions(actions: PetHoverAction[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HOVER_KEY, JSON.stringify(actions.slice(0, MAX_HOVER_ACTIONS)));
  } catch {
    // 隐私模式下写不进去，保持当前会话内存状态即可。
  }
}

export function readPetSound(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
}

export function writePetSound(on: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SOUND_KEY, on ? "on" : "off");
  } catch {
    // ignore
  }
}

export function readDoubleClickChat(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(DOUBLE_CLICK_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeDoubleClickChat(on: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DOUBLE_CLICK_KEY, on ? "on" : "off");
  } catch {
    // ignore
  }
}

export function readPetRoam(): PetRoamMode | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(ROAM_KEY);
    return value === "off" || value === "calm" || value === "free" ? value : null;
  } catch {
    return null;
  }
}

export function writePetRoam(mode: PetRoamMode) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ROAM_KEY, mode);
  } catch {
    // ignore
  }
}

export function nextRoam(mode: PetRoamMode): PetRoamMode {
  if (mode === "off") return "calm";
  if (mode === "calm") return "free";
  return "off";
}

export function readPetTts(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(TTS_KEY) === "on";
  } catch {
    return false;
  }
}

export function writePetTts(on: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TTS_KEY, on ? "on" : "off");
  } catch {
    // ignore
  }
}

/** 用户自己的显示大小倍率，照 Coopanion 的 100% 基准；不写进管理员配置。 */
export function readPetScale(): number {
  if (typeof window === "undefined") return 1;
  try {
    const raw = Number(window.localStorage.getItem(SCALE_KEY));
    return Number.isFinite(raw) && raw >= 0.5 && raw <= 3 ? raw : 1;
  } catch {
    return 1;
  }
}

export function writePetScale(scale: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SCALE_KEY, String(Math.min(3, Math.max(0.5, scale))));
  } catch {
    // ignore
  }
}

/** 透明度只作用于身体，不作用于气泡和菜单。 */
export function readPetFade(): number {
  if (typeof window === "undefined") return 1;
  try {
    const raw = Number(window.localStorage.getItem(FADE_KEY));
    return Number.isFinite(raw) && raw >= 0.4 && raw <= 1 ? raw : 1;
  } catch {
    return 1;
  }
}

export function writePetFade(fade: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FADE_KEY, String(Math.min(1, Math.max(0.4, fade))));
  } catch {
    // ignore
  }
}

export function actionLabel(action: PetHoverAction, zh: boolean): string {
  const labels: Record<PetHoverAction, [string, string]> = {
    chat: ["聊天", "Chat"],
    voice: ["语音", "Voice"],
    pat: ["摸头", "Pat"],
    settings: ["设置", "Settings"],
    notebook: ["小本子", "Notebook"],
    friends: ["友谊", "Friendship"],
    quota: ["额度", "Quota"],
    roam: ["走动", "Roam"],
    sound: ["音效", "Sound"],
    theme: ["夜间", "Night"],
    size: ["大小", "Size"],
    fade: ["透明度", "Fade"],
    dress: ["装扮", "Dress"],
    hide: ["隐藏", "Hide"],
  };
  return labels[action][zh ? 0 : 1];
}
