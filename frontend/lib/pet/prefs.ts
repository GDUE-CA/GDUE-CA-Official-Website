/**
 * 桌宠相处偏好：初始化向导写入，聊天/行走/设置读取。
 *
 * 只放浏览器本地；账号昵称仍然以后端 bootstrap 为准，不在这里重复存。
 */
export type PetPersona = "gentle" | "lively" | "deadpan";
export type PetWalk = "calm" | "normal" | "lively";

export type PetPrefs = {
  persona: PetPersona;
  walk: PetWalk;
};

const KEY = "gdueca:pet:onboarding:v1";

function keyFor(userId: string | null | undefined) {
  return `${KEY}:${userId || "anonymous"}`;
}

export function readPetPrefs(userId: string | null | undefined): PetPrefs | null {
  try {
    const raw = localStorage.getItem(keyFor(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PetPrefs>;
    if (
      (parsed.persona === "gentle" || parsed.persona === "lively" || parsed.persona === "deadpan") &&
      (parsed.walk === "calm" || parsed.walk === "normal" || parsed.walk === "lively")
    ) {
      return { persona: parsed.persona, walk: parsed.walk };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function savePetPrefs(userId: string | null | undefined, prefs: PetPrefs) {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}
