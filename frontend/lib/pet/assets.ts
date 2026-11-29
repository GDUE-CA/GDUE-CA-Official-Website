/**
 * 网页桌宠的角色缩略图映射。
 *
 * 身体、表情和装扮全部来自 Coopanion（`public/coopanion/`）。这里只负责
 * 把站内角色换成对应 scheme 的缩略图，用于折叠头像、设置里的角色卡和
 * Coopanion 加载失败时的兜底图；不再保留 CrossPet 的逐帧贴图。
 */
export type PetExpression =
  | "idle"
  | "blink"
  | "happy"
  | "pat"
  | "pout"
  | "puffed"
  | "sulk"
  | "redhot"
  | "coaxed"
  | "forgiven"
  | "thinking"
  | "listening"
  | "sleepy"
  | "walk"
  | "greet";

const SCHEME_THUMB: Record<string, string> = {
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

function thumbFor(characterKey: string): string {
  return SCHEME_THUMB[characterKey] ?? SCHEME_THUMB["big-fish"];
}

/** 表情参数保留给调用方兼容；Coopanion 身体自己动，不再按表情换帧。 */
export function petFrame(characterKey: string, _expression: PetExpression): string {
  return `/coopanion/whale/thumbs/${thumbFor(characterKey)}.png`;
}

export function petAvatar(characterKey: string): string {
  return `/coopanion/whale/thumbs/${thumbFor(characterKey)}.png`;
}

export function angerExpression(anger: number): PetExpression {
  if (anger >= 90) return "redhot";
  if (anger >= 55) return "puffed";
  if (anger >= 25) return "pout";
  return "idle";
}

export function angerLabel(anger: number): string {
  if (anger >= 90) return "红温";
  if (anger >= 55) return "鼓脸";
  if (anger >= 25) return "不耐烦";
  return "心情不错";
}
