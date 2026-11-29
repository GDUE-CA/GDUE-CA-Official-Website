/**
 * Coopanion 大肥鱼的装扮。
 *
 * 形象：DeepSeek 大肥鱼（默认）与 Claude 娘（导入的 gpt-claude 形象包）。
 * 大肥鱼另有 8 套配色（DeepSeek 在中转站伪装其他 AI 的梗）与 3 套服装；
 * Claude 娘只有原画一套，不套大肥鱼的配色/服装。
 */
export type CoopanionOutfit = "maid" | "cape" | "crew";
export type CoopanionFigure = "big-fish" | "claude";
export type CoopanionScheme =
  | "deepseek"
  | "harness"
  | "chatgpt"
  | "claude"
  | "gemini"
  | "qwen"
  | "kimi"
  | "minimax";

export const COOPANION_OUTFITS: {
  id: CoopanionOutfit;
  label: "outfitMaid" | "outfitCape" | "outfitCrew";
}[] = [
  { id: "maid", label: "outfitMaid" },
  { id: "cape", label: "outfitCape" },
  { id: "crew", label: "outfitCrew" },
];

export const COOPANION_FIGURE_OPTIONS: {
  id: CoopanionFigure;
  label: string;
  sub: string;
  tagline: string;
  thumb: string;
}[] = [
  { id: "big-fish", label: "大肥鱼", sub: "DeepSeek", tagline: "有点懒、爱吃、但会认真记住你", thumb: "/coopanion/whale/thumbs/deepseek.png" },
  { id: "claude", label: "Claude 娘", sub: "Claude", tagline: "温柔、安静、爱读书，有点害羞，抱着一本书，用羽毛笔写字", thumb: "/coopanion/gpt-claude/thumbs/gpt-claude.png" },
];

export const COOPANION_SCHEME_OPTIONS: {
  id: CoopanionScheme;
  label: string;
}[] = [
  { id: "deepseek", label: "DeepSeek" },
  { id: "harness", label: "DeepSeek Harness" },
  { id: "chatgpt", label: "ChatGPT" },
  { id: "claude", label: "Claude" },
  { id: "gemini", label: "Gemini" },
  { id: "qwen", label: "千问" },
  { id: "kimi", label: "Kimi" },
  { id: "minimax", label: "MiniMax" },
];

export const COOPANION_SCHEMES: Record<string, CoopanionScheme> = {
  "big-fish": "deepseek",
  deepseek: "deepseek",
  claude: "claude",
  gpt: "chatgpt",
  kimi: "kimi",
  gemini: "gemini",
  qwen: "qwen",
  doubao: "qwen",
  glm: "harness",
  grok: "minimax",
};

/** 第一次看到这只鱼时穿哪套；之后以用户选择为准。 */
const DEFAULT_OUTFIT: CoopanionOutfit = "maid";
const DEFAULT_SCHEME: CoopanionScheme = "deepseek";

const OUTFIT_PREFIX = "gdueca:pet:outfit:";
const SCHEME_KEY = "gdueca:pet:scheme";
const FIGURE_KEY = "gdueca:pet:figure";

export function isCoopanionFigure(value: unknown): value is CoopanionFigure {
  return value === "big-fish" || value === "claude";
}

export function normalizeFigure(
  value: unknown,
  fallback: CoopanionFigure,
  allowed: CoopanionFigure[],
): CoopanionFigure {
  if (isCoopanionFigure(value) && allowed.includes(value)) return value;
  return allowed.includes(fallback) ? fallback : allowed[0];
}

export function readPetFigure(allowed: CoopanionFigure[] = ["big-fish", "claude"]): CoopanionFigure {
  if (typeof window === "undefined") return normalizeFigure("big-fish", "big-fish", allowed);
  try {
    return normalizeFigure(window.localStorage.getItem(FIGURE_KEY), "big-fish", allowed);
  } catch {
    return normalizeFigure("big-fish", "big-fish", allowed);
  }
}

export function writePetFigure(figure: CoopanionFigure) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FIGURE_KEY, figure);
  } catch {
    // 忽略隐私模式下的写入失败。
  }
}

export function isCoopanionScheme(value: unknown): value is CoopanionScheme {
  return COOPANION_SCHEME_OPTIONS.some((item) => item.id === value);
}

export function isCoopanionOutfit(value: unknown): value is CoopanionOutfit {
  return value === "maid" || value === "cape" || value === "crew";
}

/**
 * 角色 key 历史上被当成“角色”，现在统一解释成 DeepSeek 的配色。
 * 传入 scheme 本身或旧 character_key 都兼容，避免旧存档/旧宠物直接失效。
 */
export function coopanionScheme(
  schemeOrCharacter: string,
  outfit?: CoopanionOutfit,
): string {
  const scheme = isCoopanionScheme(schemeOrCharacter)
    ? schemeOrCharacter
    : COOPANION_SCHEMES[schemeOrCharacter] ?? DEFAULT_SCHEME;
  return `${scheme}-${outfit ?? DEFAULT_OUTFIT}`;
}

export function defaultOutfit(_characterKey?: string): CoopanionOutfit {
  return DEFAULT_OUTFIT;
}

export function normalizeOutfit(
  value: unknown,
  fallback: CoopanionOutfit,
  allowed: CoopanionOutfit[],
): CoopanionOutfit {
  if (isCoopanionOutfit(value) && allowed.includes(value)) return value;
  return allowed.includes(fallback) ? fallback : allowed[0];
}

export function normalizeScheme(
  value: unknown,
  fallback: CoopanionScheme,
  allowed: CoopanionScheme[],
): CoopanionScheme {
  if (isCoopanionScheme(value) && allowed.includes(value)) return value;
  return allowed.includes(fallback) ? fallback : allowed[0];
}

export function readPetOutfit(characterKey: string): CoopanionOutfit {
  if (typeof window === "undefined") return DEFAULT_OUTFIT;
  try {
    const raw = window.localStorage.getItem(`${OUTFIT_PREFIX}${characterKey}`);
    if (isCoopanionOutfit(raw)) return raw;
  } catch {
    // localStorage 被禁用时退回默认装扮。
  }
  return DEFAULT_OUTFIT;
}

export function writePetOutfit(characterKey: string, outfit: CoopanionOutfit) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${OUTFIT_PREFIX}${characterKey}`, outfit);
  } catch {
    // 写不进去也不影响当前这次渲染。
  }
}

export function readPetScheme(allowed: CoopanionScheme[] = COOPANION_SCHEME_OPTIONS.map((item) => item.id)): CoopanionScheme {
  if (typeof window === "undefined") return normalizeScheme(DEFAULT_SCHEME, DEFAULT_SCHEME, allowed);
  try {
    return normalizeScheme(window.localStorage.getItem(SCHEME_KEY), DEFAULT_SCHEME, allowed);
  } catch {
    return normalizeScheme(DEFAULT_SCHEME, DEFAULT_SCHEME, allowed);
  }
}

export function writePetScheme(scheme: CoopanionScheme) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SCHEME_KEY, scheme);
  } catch {
    // 忽略隐私模式下的写入失败。
  }
}
