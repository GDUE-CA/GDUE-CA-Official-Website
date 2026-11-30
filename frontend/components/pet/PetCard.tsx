"use client";

/**
 * 单只网页桌宠：身体直接站在页面上，面板只是它旁边的一块浮层。
 *
 * 不是「把宠物装进 280×340 的卡片」：
 * - 大肥鱼在整页舞台上按 Coopanion 自己的 free roam 走动；
 * - 名称、心情、聊天、设置等入口收在脚下的胶囊里，随脚底坐标移动；
 * - 打开面板时，面板贴着身体右侧/左侧展开，身体仍然留在页面上；
 * - 身体本身就能拎起来拖、甩出去，带 Coopanion 的拖拽/落地动画。
 *
 * 多宠排队、行走、站点事件由 PetLayer 管。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/i18n/provider";
import { useTheme } from "@/lib/hooks/useTheme";
import type { PetBootstrap, Pet, PetCharacter, Quota } from "@/lib/api/pet";
import { angerExpression, angerLabel, petAvatar, petFrame } from "@/lib/pet/assets";
import type { PetExpression } from "@/lib/pet/assets";
import {
  COOPANION_FIGURE_OPTIONS, COOPANION_SCHEMES, coopanionScheme, defaultOutfit, isCoopanionScheme,
  normalizeFigure, normalizeOutfit, normalizeScheme, readPetFigure, readPetOutfit, readPetScheme,
  writePetFigure, writePetOutfit, writePetScheme,
  type CoopanionFigure, type CoopanionOutfit, type CoopanionScheme,
} from "@/lib/pet/outfits";
import {
  actionLabel, DEFAULT_HOVER_ACTIONS, MAX_HOVER_ACTIONS, nextRoam, readDoubleClickChat,
  readHoverActions, readPetFade, readPetRoam, readPetScale, readPetSound, readPetTts,
  writeDoubleClickChat, writeHoverActions, writePetFade, writePetRoam, writePetScale, writePetSound, writePetTts,
  type PetHoverAction, type PetRoamMode,
} from "@/lib/pet/interactions";
import { createPetSfx, type PetSfx } from "@/lib/pet/sfx";
import { petStrings } from "@/lib/pet/strings";
import { PetInlineChat } from "./PetInlineChat";
import {
  PetChatPanel,
  PetFriendsPanel,
  PetNotebookPanel,
  PetQuotaPanel,
  PetSettingsPanel,
} from "./PetPanels";
import { CoopanionStage, type CoopanionPose } from "./CoopanionStage";

export const PET_W = 200;
export const PET_H = 200;
export const PET_FOOT = 38;
const PET_SCALE = 0.62;
const PANEL_W = 360;
const PANEL_H = 540;
const EXPRESSIONS: PetExpression[] = [
  "idle", "blink", "happy", "pat", "pout", "puffed", "sulk", "redhot",
  "coaxed", "forgiven", "thinking", "listening", "sleepy", "walk", "greet",
];

export type PetBubbleItem = {
  id: number;
  text: string;
  kind: "say" | "user";
};

function isExpression(value: string): value is PetExpression {
  return (EXPRESSIONS as string[]).includes(value);
}

/** Claude 娘形象包只有一张原画缩略图；大肥鱼仍按配色取帧。 */
function figureAvatar(figure: CoopanionFigure, characterKey: string): string {
  return figure === "claude"
    ? "/coopanion/gpt-claude/thumbs/gpt-claude.png"
    : petAvatar(characterKey);
}

function figureFrame(figure: CoopanionFigure, characterKey: string, expression: PetExpression): string {
  return figure === "claude"
    ? "/coopanion/gpt-claude/thumbs/gpt-claude.png"
    : petFrame(characterKey, expression);
}

/** 十个站内角色都落在 Coopanion 的大肥鱼身体上；配色与装扮见 lib/pet/outfits。 */

export type PetTab = "chat" | "settings" | "notebook" | "friends" | "quota";

type Props = {
  pet: Pet;
  character: PetCharacter;
  t: ReturnType<typeof petStrings>;
  bootstrap: PetBootstrap;
  left: number;
  top: number;
  viewportW: number;
  viewportH: number;
  guest: boolean;
  open: boolean;
  tab: PetTab;
  bubbles: PetBubbleItem[];
  expression: string;
  paused: boolean;
  /** 初始化向导里的走动频率；只影响 Coopanion 自由漫游的节奏。 */
  walk?: "calm" | "normal" | "lively";
  onMove: (x: number, y: number, commit: boolean) => void;
  onOpen: (tab: PetTab) => void;
  onClose: () => void;
  onTab: (tab: PetTab) => void;
  onTap: () => void;
  onApologize: () => void;
  onExpand: () => void;
  onPatch: (patch: Partial<Pet>) => Promise<void> | void;
  onPatchAll: (patch: Partial<Pet>) => Promise<void>;
  onAdd: (characterKey: string) => Promise<void>;
  onBubble: (text: string) => void;
  onUserBubble?: (text: string) => void;
  onDismissBubble?: (id: number) => void;
  onExpression: (expression: string, ms?: number) => void;
  onQuota: (quota: Quota) => void;
  onPet: (pet: Pet) => void;
};

type GlyphName =
  | PetTab
  | "pat"
  | "apologize"
  | "close"
  | "back"
  | "voice"
  | "roam"
  | "sound"
  | "mute"
  | "theme"
  | "size"
  | "fade"
  | "dress"
  | "hide"
  | "pause"
  | "play";

function Glyph({ name }: { name: GlyphName }) {
  const common = "h-3.5 w-3.5";
  if (name === "chat") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z" /></svg>;
  if (name === "settings") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21a2 2 0 1 1-4 0v-.2a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3a2 2 0 1 1 0-4h.2a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H10a1.7 1.7 0 0 0 1-1.6V3a2 2 0 1 1 4 0v.2a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V10a1.7 1.7 0 0 0 1.6 1H21a2 2 0 1 1 0 4h-.2a1.7 1.7 0 0 0-1.4 1z" /></svg>;
  if (name === "notebook") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>;
  if (name === "friends") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z" /></svg>;
  if (name === "quota") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></svg>;
  if (name === "voice") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="3" width="6" height="10" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></svg>;
  if (name === "roam") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 20c0-6 4-9 8-9s8 3 8 9" /><path d="M8 4v4M16 4v4M12 4v4" /></svg>;
  if (name === "sound") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5L6 9H3v6h3l5 4z" /><path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12" /></svg>;
  if (name === "mute") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5L6 9H3v6h3l5 4z" /><path d="M16 9l5 6M21 9l-5 6" /></svg>;
  if (name === "theme") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>;
  if (name === "size") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 9V4h5M20 15v5h-5M9 4L4 9M15 20l5-5" /><rect x="9" y="9" width="6" height="6" rx="1" /></svg>;
  if (name === "fade") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="8" /><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" /></svg>;
  if (name === "dress") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 3l3 2 3-2 4 4-2 2 1 3-3 1v8H7v-8L4 12l1-3-2-2z" /></svg>;
  if (name === "hide") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 3l18 18" /><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10 10 0 0 1 21 12a14 14 0 0 1-2.4 3.1M6.2 6.2A14 14 0 0 0 3 12a10 10 0 0 0 4.2 5.3" /></svg>;
  if (name === "pause") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>;
  if (name === "play") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M7 4l13 8-13 8z" /></svg>;
  if (name === "pat") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 21s-7-4.3-9.5-8.5A5 5 0 0 1 12 6a5 5 0 0 1 9.5 6.5C19 16.7 12 21 12 21z" /></svg>;
  if (name === "apologize") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 21s-7-4.3-9.5-8.5A5 5 0 0 1 12 6a5 5 0 0 1 9.5 6.5C19 16.7 12 21 12 21z" /><path d="M8 13h8" /></svg>;
  if (name === "close") return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>;
  return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 19l-7-7 7-7" /></svg>;
}

function IconButton({
  label, active, children, onClick, tone = "default", touch = false,
}: {
  label: string;
  active?: boolean;
  children: ReactNode;
  onClick: () => void;
  tone?: "default" | "danger";
  touch?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`flex items-center justify-center rounded-lg transition ${
        touch ? "h-9 w-9" : "h-7 w-7"
      } ${
        active
          ? "bg-sky-500 text-white shadow-sm shadow-sky-500/20"
          : tone === "danger"
            ? "text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10"
            : "text-slate-500 hover:bg-sky-50 hover:text-sky-600 dark:text-slate-400 dark:hover:bg-sky-400/10"
      }`}
    >
      {children}
    </button>
  );
}

export function PetCard({
  pet, character, t, bootstrap, left, top, viewportW, viewportH, guest, open, tab,
  bubbles, expression, paused, walk = "normal", onMove, onOpen, onClose, onTab, onTap,
  onApologize, onExpand, onPatch, onPatchAll, onAdd, onBubble, onUserBubble, onDismissBubble,
  onExpression, onQuota, onPet,
}: Props) {
  const { locale } = useI18n();
  const { theme, setTheme } = useTheme();
  const isZh = locale.toLowerCase().startsWith("zh");
  const [idleBlink, setIdleBlink] = useState(false);
  const [pose, setPose] = useState<CoopanionPose>({
    x: left + PET_W / 2,
    y: top + PET_H,
    scale: PET_SCALE,
    mode: "idle",
    anchorX: left + PET_W / 2,
    anchorY: top + 20,
  });
  const lastPoseRef = useRef(pose);
  const lastSaveRef = useRef(0);
  const [goal, setGoal] = useState<{ x: number; y: number } | null>(null);
  const [hoverActions, setHoverActions] = useState<PetHoverAction[]>(DEFAULT_HOVER_ACTIONS);
  const [soundOn, setSoundOn] = useState(true);
  const [doubleClickChat, setDoubleClickChat] = useState(false);
  const [roamMode, setRoamMode] = useState<PetRoamMode | null>(null);
  const [localPaused, setLocalPaused] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [quickSlider, setQuickSlider] = useState<"size" | "fade" | null>(null);
  const [inlineOpen, setInlineOpen] = useState(false);
  const [voiceSignal, setVoiceSignal] = useState(0);
  const [status, setStatus] = useState<{ kind: "think" | "listen" | "work"; text: string } | null>(null);
  const [userScale, setUserScale] = useState(1);
  const [fade, setFade] = useState(1);
  const [ttsOn, setTtsOn] = useState(false);
  const sfx = useRef<PetSfx>(createPetSfx(true));
  const outfitOptions = (bootstrap.appearance?.outfit_options ?? ["maid", "cape", "crew"])
    .filter((item): item is CoopanionOutfit => item === "maid" || item === "cape" || item === "crew");
  const figureOptions = (bootstrap.appearance?.figure_options ?? ["big-fish", "claude"])
    .filter((item): item is CoopanionFigure => item === "big-fish" || item === "claude");
  const allowedFigures = figureOptions.length ? figureOptions : (["big-fish", "claude"] as CoopanionFigure[]);
  const fallbackFigure = normalizeFigure(
    bootstrap.appearance?.default_figure ?? "big-fish",
    "big-fish",
    allowedFigures,
  );
  const schemeOptions = (bootstrap.appearance?.scheme_options ?? [])
    .filter((item): item is CoopanionScheme => isCoopanionScheme(item));
  const allowedSchemes = schemeOptions.length
    ? schemeOptions
    : (["deepseek", "harness", "chatgpt", "claude", "gemini", "qwen", "kimi", "minimax"] as CoopanionScheme[]);
  const fallbackScheme = normalizeScheme(
    bootstrap.appearance?.default_scheme ?? "deepseek",
    "deepseek",
    allowedSchemes,
  );
  const fallbackWear = normalizeOutfit(
    bootstrap.appearance?.default_outfits?.[character.key] ?? defaultOutfit(character.key),
    defaultOutfit(character.key),
    outfitOptions.length ? outfitOptions : ["maid"],
  );
  // 首帧用默认装扮，挂载后再读 localStorage，避免 SSR/客户端不一致导致 hydration 报错。
  const [figure, setFigure] = useState<CoopanionFigure>(() => fallbackFigure);
  const [outfit, setOutfit] = useState<CoopanionOutfit>(() => fallbackWear);
  const [scheme, setScheme] = useState<CoopanionScheme>(() => fallbackScheme);
  const [canHover, setCanHover] = useState(false);
  // 触屏设备即使带鼠标（Windows 二合一/iPad 触控板）也要常显工具栏；
  // 用实际 pointerType 切换，比只看 media query 可靠。
  const [touchUI, setTouchUI] = useState(false);
  const [toolbarNear, setToolbarNear] = useState(false);
  const toolbarTimer = useRef<number | undefined>(undefined);
  const toolbarInside = useRef(false);
  const expressionSafe: PetExpression = isExpression(expression) ? expression : angerExpression(pet.anger);
  const hasCoopanionBody = Boolean(COOPANION_SCHEMES[character.key]);
  const mood = angerLabel(pet.anger);
  const isMobilePanel = viewportW < 768;
  const baseRoam: PetRoamMode =
    bootstrap.appearance?.roam === "off" ? "off"
      : bootstrap.appearance?.roam === "calm" || walk === "calm" ? "calm"
        : "free";
  const effectiveRoam: PetRoamMode = roamMode ?? baseRoam;
  const roamLabel = effectiveRoam === "off" ? t.roamOff : effectiveRoam === "calm" ? t.roamCalm : t.roamFree;
  const figureMeta = COOPANION_FIGURE_OPTIONS.find((item) => item.id === figure)
    ?? COOPANION_FIGURE_OPTIONS[0];
  const shownName = pet.display_name && pet.display_name !== character.name
    ? pet.display_name
    : figureMeta.label;

  // 交互偏好只在挂载后读 localStorage，避免 SSR/客户端首帧不一致。
  useEffect(() => {
    const actions = readHoverActions();
    const nextSound = readPetSound();
    setHoverActions(actions);
    setSoundOn(nextSound);
    sfx.current.setEnabled(nextSound);
    setDoubleClickChat(readDoubleClickChat());
    setRoamMode(readPetRoam());
    setUserScale(readPetScale());
    setFade(readPetFade());
    setTtsOn(readPetTts());
    return () => sfx.current.dispose();
  }, []);

  const updateHoverActions = useCallback((next: PetHoverAction[]) => {
    const clean = next.slice(0, MAX_HOVER_ACTIONS);
    setHoverActions(clean);
    writeHoverActions(clean);
  }, []);

  const toggleSound = useCallback(() => {
    setSoundOn((prev) => {
      const next = !prev;
      sfx.current.setEnabled(next);
      writePetSound(next);
      return next;
    });
  }, []);

  const changeScale = useCallback((next: number) => {
    setUserScale(next);
    writePetScale(next);
  }, []);

  const changeFade = useCallback((next: number) => {
    setFade(next);
    writePetFade(next);
  }, []);

  const changeTts = useCallback((next: boolean) => {
    setTtsOn(next);
    writePetTts(next);
  }, []);

  const setDoubleClick = useCallback((next: boolean) => {
    setDoubleClickChat(next);
    writeDoubleClickChat(next);
  }, []);

  // 管理员的装扮白名单变化时，把本地旧选择收回可用集合。
  useEffect(() => {
    setFigure(normalizeFigure(readPetFigure(allowedFigures), fallbackFigure, allowedFigures));
    setOutfit(normalizeOutfit(readPetOutfit(character.key), fallbackWear, outfitOptions));
    setScheme(normalizeScheme(readPetScheme(allowedSchemes), fallbackScheme, allowedSchemes));
    setGoal(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character.key, bootstrap.appearance]);

  const changeFigure = useCallback((next: CoopanionFigure) => {
    writePetFigure(next);
    setFigure(next);
    setGoal(null);
  }, []);

  const changeOutfit = useCallback((next: CoopanionOutfit) => {
    writePetOutfit(character.key, next);
    setOutfit(next);
    setGoal(null);
  }, [character.key]);

  const changeScheme = useCallback((next: CoopanionScheme) => {
    writePetScheme(next);
    setScheme(next);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const coarse = window.matchMedia("(any-pointer: coarse)");
    const sync = () => {
      setCanHover(mq.matches);
      // 只要设备存在粗指针（iPad、Windows 触摸屏），先按触屏模式显示工具栏；
      // 真正用鼠标移动时下面会切回 hover 模式。
      if (!mq.matches || coarse.matches) {
        setTouchUI(true);
        setToolbarNear(true);
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.pointerType === "pen") {
        setTouchUI(true);
        setToolbarNear(true);
      } else if (event.pointerType === "mouse") {
        // 二合一设备上鼠标一介入，恢复原来的 hover 显隐。
        setTouchUI(false);
      }
    };
    sync();
    mq.addEventListener("change", sync);
    coarse.addEventListener("change", sync);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("pointermove", onPointer, true);
    return () => {
      mq.removeEventListener("change", sync);
      coarse.removeEventListener("change", sync);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("pointermove", onPointer, true);
      window.clearTimeout(toolbarTimer.current);
    };
  }, []);

  useEffect(() => {
    if (open) {
      window.clearTimeout(toolbarTimer.current);
      toolbarInside.current = false;
      setToolbarNear(false);
      setInlineOpen(false);
    }
  }, [open]);

  const bodyHover = useCallback((over: boolean) => {
    window.clearTimeout(toolbarTimer.current);
    if (over) {
      setToolbarNear(true);
      return;
    }
    if (toolbarInside.current) return;
    toolbarTimer.current = window.setTimeout(() => setToolbarNear(false), 2600);
  }, []);

  const toolbarEnter = useCallback(() => {
    toolbarInside.current = true;
    window.clearTimeout(toolbarTimer.current);
    setToolbarNear(true);
  }, []);

  const toolbarLeave = useCallback(() => {
    toolbarInside.current = false;
    window.clearTimeout(toolbarTimer.current);
    toolbarTimer.current = window.setTimeout(() => setToolbarNear(false), 2600);
  }, []);

  // 大肥鱼由 Coopanion 身体自己眨眼；其他静态帧角色保留原来的定时眨眼。
  useEffect(() => {
    if (hasCoopanionBody || open || pet.collapsed || expressionSafe !== "idle") {
      const reset = setTimeout(() => setIdleBlink(false), 0);
      return () => clearTimeout(reset);
    }
    let alive = true;
    let blinkTimer: ReturnType<typeof setTimeout> | undefined;
    let openTimer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      blinkTimer = setTimeout(() => {
        if (!alive) return;
        setIdleBlink(true);
        openTimer = setTimeout(() => {
          if (!alive) return;
          setIdleBlink(false);
          schedule();
        }, 280);
      }, 3600 + Math.random() * 3200);
    };
    schedule();
    return () => {
      alive = false;
      if (blinkTimer) clearTimeout(blinkTimer);
      if (openTimer) clearTimeout(openTimer);
    };
  }, [expressionSafe, hasCoopanionBody, open, pet.collapsed]);

  const shownExpression: PetExpression = idleBlink ? "blink" : expressionSafe;

  // 外部把位置重置时（例如“回到右下角”），让 Coopanion 自己走过去；
  // 正常漫游回写位置时 target 与最后一帧 pose 基本重合，不会触发。
  useEffect(() => {
    const target = { x: left + PET_W / 2, y: top + PET_H };
    const current = lastPoseRef.current;
    if (Math.abs(target.x - current.x) > 18 || Math.abs(target.y - current.y) > 18) {
      setGoal(target);
    }
  }, [left, top]);

  // Coopanion 的 free roam / 拖拽 / 抛掷都在整页舞台里完成，这里只负责
  // 把脚底坐标同步给工具栏、面板，并按节流写回后端。
  const handlePose = useCallback((next: CoopanionPose) => {
    const prev = lastPoseRef.current;
    const bodyMoved = next.body && (!prev.body
      || Math.abs(next.body.left - prev.body.left) > 2
      || Math.abs(next.body.top - prev.body.top) > 2
      || Math.abs(next.body.right - prev.body.right) > 2
      || Math.abs(next.body.bottom - prev.body.bottom) > 2);
    if (bodyMoved
      || Math.abs(prev.x - next.x) > 0.8 || Math.abs(prev.y - next.y) > 0.8
      || Math.abs(prev.scale - next.scale) > 0.01 || prev.mode !== next.mode) {
      lastPoseRef.current = next;
      setPose(next);
    }

    const bodyW = PET_W * Math.max(0.1, next.scale);
    const bodyH = PET_H * Math.max(0.1, next.scale);
    const maxX = Math.max(1, viewportW - bodyW);
    const maxY = Math.max(1, viewportH - bodyH - PET_FOOT);
    const shifted = next.x - bodyW / 2;
    const shiftedY = next.y - bodyH;
    const commit = (prev.mode === "drag" || prev.mode === "air") && next.mode !== "drag" && next.mode !== "air";
    const walking = next.mode === "walk" || next.mode === "run";
    if (!walking && (commit || performance.now() - lastSaveRef.current > 5000)) {
      lastSaveRef.current = performance.now();
      onMove(
        Math.min(1, Math.max(0, shifted / maxX)),
        Math.min(1, Math.max(0, shiftedY / maxY)),
        true,
      );
    }
  }, [onMove, viewportH, viewportW]);

  // 折叠时变成小头像，展开后从当前脚底位置继续。
  if (pet.collapsed) {
    return (
      <div className="pointer-events-none absolute inset-0">
        <button
          type="button"
          aria-label={shownName}
          onClick={onExpand}
          className="pointer-events-auto absolute flex h-[72px] w-[72px] -translate-x-1/2 -translate-y-full touch-none items-center justify-center rounded-full border border-white/70 bg-white/80 shadow-lg shadow-sky-900/10 backdrop-blur-xl transition-[left,top] duration-500 dark:border-slate-700 dark:bg-slate-900/80"
          style={{ left: pose.x, top: pose.y }}
        >
          <img src={figureAvatar(figure, character.key)} alt={shownName} className="h-[58px] w-[58px] rounded-full object-cover" />
        </button>
      </div>
    );
  }

  // 面板优先贴在身体右边，右边放不下就换左边；两边都放不下时夹在视口内。
  const panelGap = 10;
  const safe = 8;
  const bodyHalf = PET_W * (pose.scale || 1) / 2;
  // 以身体实际渲染包围盒为准；Coopanion 内部坐标偶尔和 DOM 位置不同步时，
  // 触屏上会出现工具栏留在旧位置、和身体分离的假“卡死”。
  const bodyLeft = pose.body?.left ?? (pose.x - bodyHalf);
  const bodyRight = pose.body?.right ?? (pose.x + bodyHalf);
  const bodyTop = pose.body?.top ?? (pose.y - PET_H * (pose.scale || 1));
  const touchToolbar = touchUI || !canHover;
  const rightFits = bodyRight + panelGap + PANEL_W <= viewportW - safe;
  const leftFits = bodyLeft - panelGap - PANEL_W >= safe;
  let panelLeft = rightFits ? bodyRight + panelGap : bodyLeft - panelGap - PANEL_W;
  if (!rightFits && !leftFits) {
    panelLeft = Math.min(Math.max(safe, bodyLeft - panelGap - PANEL_W), viewportW - PANEL_W - safe);
  }
  const panelTop = Math.min(
    Math.max(safe, pose.y - PANEL_H + 40),
    Math.max(safe, viewportH - PANEL_H - safe),
  );
  // Coopanion 的悬浮按钮贴在身体一侧，不挂在脚下。
  const toolbarWidth = touchToolbar ? 44 : 38;
  const toolbarOnRight = bodyRight + 8 + toolbarWidth <= viewportW - 8;
  const toolbarLeft = toolbarOnRight
    ? bodyRight + 8
    : Math.max(8, bodyLeft - 8 - toolbarWidth);
  const toolbarButton = touchToolbar ? 36 : 28;
  const toolbarHeight = Math.max(1, hoverActions.length + (pet.anger >= 55 ? 1 : 0)) * toolbarButton + (touchToolbar ? 12 : 8);
  const toolbarTop = Math.min(
    Math.max(8, bodyTop + (pose.y - bodyTop) * 0.55 - toolbarHeight / 2),
    Math.max(8, viewportH - toolbarHeight - 8),
  );
  // 照 Coopanion：桌面上平时不挂工具栏，鼠标靠近身体才弹出，移开后留一会儿再收。
  // 触屏没有 hover，工具栏常显，并且按钮放大到手指可点。
  const showToolbar = !open && !menu && !inlineOpen && (touchToolbar || toolbarNear);

  const toggleRoam = useCallback(() => {
    const next = nextRoam(effectiveRoam);
    setRoamMode(next);
    writePetRoam(next);
  }, [effectiveRoam]);

  const openInline = useCallback(() => {
    setMenu(null);
    setQuickSlider(null);
    setToolbarNear(false);
    setInlineOpen(true);
  }, []);

  const openPanel = useCallback((next: PetTab) => {
    setInlineOpen(false);
    onOpen(next);
  }, [onOpen]);

  const openVoice = useCallback(() => {
    setVoiceSignal((value) => value + 1);
    openInline();
  }, [openInline]);

  const runAction = useCallback((action: PetHoverAction, fromMenu = false) => {
    const close = () => { if (fromMenu) setMenu(null); };
    const closeAll = () => { close(); setQuickSlider(null); };
    switch (action) {
      case "chat": openInline(); closeAll(); break;
      case "voice": openVoice(); closeAll(); break;
      case "pat": onTap(); closeAll(); break;
      case "settings": openPanel("settings"); closeAll(); break;
      case "notebook": openPanel("notebook"); closeAll(); break;
      case "friends": openPanel("friends"); closeAll(); break;
      case "quota": openPanel("quota"); closeAll(); break;
      case "roam": toggleRoam(); close(); break;
      case "sound": toggleSound(); close(); break;
      case "theme": setTheme(theme === "dark" ? "light" : "dark"); close(); break;
      case "size": setQuickSlider((value) => value === "size" ? null : "size"); close(); break;
      case "fade": setQuickSlider((value) => value === "fade" ? null : "fade"); close(); break;
      case "dress": openPanel("settings"); closeAll(); break;
      case "hide": void onPatch({ hidden: true }); closeAll(); break;
      default: break;
    }
  }, [onPatch, onTap, openInline, openPanel, openVoice, setTheme, theme, toggleRoam, toggleSound]);

  const handleDoubleClick = useCallback(() => {
    if (doubleClickChat) openInline();
  }, [doubleClickChat, openInline]);

  useEffect(() => {
    if (!menu) return;
    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-pet-ui="context-menu"]')) return;
      setMenu(null);
    };
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("pointerdown", closeOnOutside, true);
    window.addEventListener("keydown", closeOnKey);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutside, true);
      window.removeEventListener("keydown", closeOnKey);
    };
  }, [menu]);

  useEffect(() => {
    if (!quickSlider) return;
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setQuickSlider(null);
    };
    window.addEventListener("keydown", closeOnKey);
    return () => window.removeEventListener("keydown", closeOnKey);
  }, [quickSlider]);

  const panel = (
    <div className="flex h-full w-full flex-col overflow-hidden">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-slate-200/60 px-2 dark:border-slate-700/60">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${pet.anger >= 55 ? "bg-rose-400" : "bg-emerald-400"}`} />
        <span className="max-w-[86px] truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200">
          {shownName}
        </span>
        <span className="truncate text-[9px] text-slate-400">{paused ? t.panelPaused : mood}</span>
        <div className="min-w-0 flex-1" />
        {(["chat", "settings", "notebook", "friends", "quota"] as PetTab[]).map((item) => (
          <IconButton key={item} label={item} active={tab === item} onClick={() => onTab(item)}>
            <Glyph name={item} />
          </IconButton>
        ))}
        <IconButton label={t.close} onClick={onClose}><Glyph name="close" /></IconButton>
      </div>
      <div className="min-h-0 flex-1">
        {tab === "chat" ? (
          <PetChatPanel pet={pet} character={character} t={t} bootstrap={bootstrap} guest={guest}
            figure={figure}
            voiceSignal={voiceSignal}
            onStatus={setStatus}
            onUserBubble={onUserBubble}
            onPatch={onPatch} onPatchAll={onPatchAll} onAdd={onAdd}
            onBubble={onBubble} onExpression={onExpression} onQuota={onQuota} onPet={onPet}
            onOpenPanel={(next) => onTab(next)} />
        ) : null}
        {tab === "settings" ? (
          <PetSettingsPanel pet={pet} character={character} t={t} bootstrap={bootstrap}
            figure={figure} figureOptions={allowedFigures} onFigure={changeFigure}
            figureTagline={figureMeta.tagline}
            outfit={outfit} outfitOptions={outfitOptions} onOutfit={changeOutfit}
            scheme={scheme} schemeOptions={allowedSchemes} onScheme={changeScheme}
            hoverActions={hoverActions} onHoverActions={updateHoverActions}
            soundOn={soundOn} onSound={(next) => { if (next !== soundOn) toggleSound(); }}
            ttsOn={ttsOn} onTts={changeTts}
            doubleClickChat={doubleClickChat} onDoubleClickChat={setDoubleClick}
            roamMode={effectiveRoam} roamLabel={roamLabel} onRoam={toggleRoam}
            userScale={userScale} onUserScale={changeScale}
            fade={fade} onFade={changeFade}
            onPatch={onPatch} onPatchAll={onPatchAll} onAdd={onAdd}
            onBubble={onBubble} onExpression={onExpression} onQuota={onQuota} onPet={onPet}
            onOpenPanel={(next) => onTab(next)} />
        ) : null}
        {tab === "notebook" ? (
          <PetNotebookPanel pet={pet} character={character} t={t} bootstrap={bootstrap}
            onPatch={onPatch} onPatchAll={onPatchAll} onAdd={onAdd}
            onBubble={onBubble} onExpression={onExpression} onQuota={onQuota} onPet={onPet}
            onOpenPanel={(next) => onTab(next)} />
        ) : null}
        {tab === "friends" ? (
          <PetFriendsPanel pet={pet} character={character} t={t} bootstrap={bootstrap}
            onPatch={onPatch} onPatchAll={onPatchAll} onAdd={onAdd}
            onBubble={onBubble} onExpression={onExpression} onQuota={onQuota} onPet={onPet}
            onOpenPanel={(next) => onTab(next)} />
        ) : null}
        {tab === "quota" ? (
          <PetQuotaPanel pet={pet} character={character} t={t} bootstrap={bootstrap}
            onPatch={onPatch} onPatchAll={onPatchAll} onAdd={onAdd}
            onBubble={onBubble} onExpression={onExpression} onQuota={onQuota} onPet={onPet}
            onOpenPanel={(next) => onTab(next)} />
        ) : null}
      </div>
    </div>
  );

  const anchorX = pose.anchorX ?? pose.x;
  const anchorY = pose.anchorY ?? Math.max(8, pose.y - 190);
  const showStatus = Boolean(status && bubbles.length === 0);
  // 手机屏幕放不下三条完整气泡：只显示最新一条，保持“回复在头顶”的固定关系。
  // 桌面和平板仍保留三条队列，方便回看刚才的对话。
  const compactBubble = viewportW < 768;
  const shownBubbles = compactBubble ? bubbles.slice(-1) : bubbles;
  const bubbleUnit = compactBubble ? 46 : 58;
  const bubbleStackHeight = shownBubbles.length * bubbleUnit + (showStatus ? 30 : 0);
  const bubbleWidth = compactBubble ? Math.min(240, Math.max(180, viewportW - 24)) : 230;
  const bubbleAnchorY = compactBubble ? bodyTop : anchorY;
  const bubbleAbove = bubbleAnchorY - 6 - bubbleStackHeight >= 92;
  // 桌宠走动时 anchorX 可能比身体包围盒慢一拍，气泡以身体中心为准，
  // 这样手机端即使贴边也仍然压在头顶，而不是回到屏幕最左侧。
  const bubbleAnchorX = compactBubble
    ? (bodyLeft + bodyRight) / 2
    : anchorX;
  // 头顶放不下时：手机改成导航下方的整行提示，其他尺寸仍贴身体左侧。
  const bubbleLeft = bubbleAbove
    ? compactBubble
      ? Math.max(8 + bubbleWidth / 2, Math.min(bubbleAnchorX, viewportW - 8 - bubbleWidth / 2))
      : anchorX
    : compactBubble
      ? 8
      : Math.max(8, bodyLeft - 238);
  const bubbleTop = bubbleAbove
    ? bubbleAnchorY - 6
    : compactBubble
      ? 92
      : Math.min(Math.max(92, anchorY + 16), Math.max(92, viewportH - bubbleStackHeight - 8));
  const menuLeft = menu ? Math.min(Math.max(8, menu.x), Math.max(8, viewportW - 246)) : 0;
  const menuTop = menu ? Math.min(Math.max(8, menu.y), Math.max(8, viewportH - 236)) : 0;
  // 内联对话卡优先贴在头顶；头顶放不下时挪到身体两侧，避开导航和脸。
  const inlineWidth = Math.min(340, Math.max(280, viewportW - 16));
  const inlineAbove = anchorY - 12 - 286 >= 92;
  const inlineLeftSpace = bodyLeft - inlineWidth - 8;
  const inlineRightSpace = viewportW - bodyRight - inlineWidth - 8;
  const inlineSideLeft = inlineLeftSpace >= 8;
  const inlineSideRight = inlineRightSpace >= 8;
  const inlineLeft = inlineAbove
    ? Math.max(8 + inlineWidth / 2, Math.min(anchorX, viewportW - 8 - inlineWidth / 2))
    : inlineSideLeft
      ? inlineLeftSpace
      : inlineSideRight
        ? bodyRight + 8
        : Math.max(8, Math.min(bodyLeft - inlineWidth - 8, viewportW - inlineWidth - 8));
  const inlineTop = inlineAbove
    ? anchorY - 10
    : Math.min(Math.max(92, anchorY - 360), Math.max(92, viewportH - 380));
  const quickW = 196;
  const quickLeftSpace = bodyLeft - quickW - 10;
  const quickRightSpace = viewportW - bodyRight - quickW - 10;
  const quickLeft = quickLeftSpace >= 8
    ? quickLeftSpace
    : quickRightSpace >= 8
      ? bodyRight + 10
      : Math.max(8, Math.min(pose.x - quickW / 2, viewportW - quickW - 8));
  const quickTop = Math.min(Math.max(92, anchorY - 160), Math.max(92, viewportH - 170));

  return (
    <div className="group pointer-events-none absolute inset-0">
      {hasCoopanionBody ? (
        <CoopanionStage
          key={`${character.key}-${figure}-${scheme}-${outfit}`}
          expression={expressionSafe}
          anger={pet.anger}
          open={open || inlineOpen}
          paused={paused || localPaused || effectiveRoam === "off"}
          bubble={inlineOpen ? "" : bubbles[bubbles.length - 1]?.text ?? ""}
          status={status?.kind ?? null}
          dialogOpen={open || inlineOpen || Boolean(menu)}
          sfx={sfx.current}
          figure={figure}
          scheme={figure === "claude" ? "claude" : coopanionScheme(scheme, outfit)}
          roam={effectiveRoam}
          startX={pose.x}
          startY={pose.y}
          scale={(bootstrap.appearance?.scale ?? PET_SCALE) * userScale}
          topMargin={isMobilePanel ? Math.min(210, Math.round(viewportH * 0.3)) : 0}
          fade={fade}
          goal={goal}
          fallbackSrc={figureFrame(figure, character.key, shownExpression)}
          alt={shownName}
          onHover={bodyHover}
          onPat={onTap}
          onPose={handlePose}
          onContextMenu={(point) => setMenu(point)}
          onDoubleClick={handleDoubleClick}
        />
      ) : (
        <button
          type="button"
          aria-label={t.dragTip}
          className="pointer-events-auto absolute flex -translate-x-1/2 -translate-y-full items-end justify-center"
          style={{ left: pose.x, top: pose.y, width: PET_W, height: PET_H }}
          onClick={onTap}
          onPointerEnter={() => bodyHover(true)}
          onPointerLeave={() => bodyHover(false)}
        >
          <img
            src={petFrame(character.key, shownExpression)}
            alt={shownName}
            draggable={false}
            className={`pet-sprite select-none object-contain drop-shadow-[0_10px_18px_rgba(14,116,144,0.18)] transition-transform duration-300 ${
              open ? "scale-95" : expressionSafe === "walk" ? "pet-walk" : "pet-breathe"
            }`}
            style={{ maxHeight: PET_H - 8, maxWidth: PET_W - 8 }}
          />
        </button>
      )}

      {!inlineOpen && (showStatus || bubbles.length) ? (
        <div
          className={`pointer-events-none absolute z-[70] flex flex-col items-stretch gap-1 ${bubbleAbove ? "-translate-x-1/2 -translate-y-full" : ""}`}
          style={{ left: bubbleLeft, top: bubbleTop, width: bubbleWidth }}
        >
          {showStatus ? (
            <div className="flex items-center gap-1.5 rounded-full border border-sky-200/80 bg-white/95 px-2.5 py-1 text-[10px] leading-4 text-sky-700 shadow-md shadow-sky-900/5 dark:border-sky-400/20 dark:bg-slate-800/95 dark:text-sky-200">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
              <span className="truncate">{status?.text}</span>
            </div>
          ) : null}
          {shownBubbles.map((item) => {
            const mine = item.kind === "user";
            return (
              <button
                key={item.id}
                type="button"
                data-pet-ui="bubble"
                title={t.close}
                onClick={(event) => {
                  event.stopPropagation();
                  onDismissBubble?.(item.id);
                }}
                className={`pointer-events-auto w-full border text-left shadow-lg transition hover:-translate-y-0.5 ${
                  compactBubble
                    ? "rounded-xl px-2 py-1.5 text-[10.5px] leading-4"
                    : "rounded-2xl px-2.5 py-2 text-[11px] leading-4"
                } ${
                  mine
                    ? "border-dashed border-amber-300/90 bg-amber-50/95 text-amber-900 shadow-amber-900/5 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
                    : "border-sky-200/80 bg-white/95 text-slate-700 shadow-sky-900/5 dark:border-sky-400/20 dark:bg-slate-800/95 dark:text-slate-200"
                }`}
              >
                {mine ? <span className="mb-0.5 block text-[9px] text-amber-600/80 dark:text-amber-300/80">{t.you}</span> : null}
                <span className={`${compactBubble ? "line-clamp-2" : "line-clamp-3"} whitespace-pre-wrap`}>{item.text}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div
        className="pointer-events-none absolute z-20"
        style={{ left: toolbarLeft, top: toolbarTop }}
      >
        <div
          title={t.dragTip}
          data-pet-ui="toolbar"
          onPointerEnter={toolbarEnter}
          onPointerLeave={toolbarLeave}
          className={`flex flex-col items-center rounded-full border border-white/60 bg-white/85 shadow-md shadow-sky-900/5 backdrop-blur-md transition-all duration-200 dark:border-slate-700/70 dark:bg-slate-900/85 ${
            touchToolbar ? "w-11 gap-1 px-1.5 py-1.5" : "w-9 gap-0.5 px-1 py-1"
          } ${
            showToolbar
              ? "pointer-events-auto translate-x-0 opacity-100"
              : "pointer-events-none translate-x-1 opacity-0"
          }`}
        >
          {hoverActions.map((action) => {
            const active =
              (action === "sound" && soundOn)
              || (action === "theme" && theme === "dark")
              || (action === "roam" && effectiveRoam !== "off")
              || (action === "size" && quickSlider === "size")
              || (action === "fade" && quickSlider === "fade");
            const label =
              action === "roam" ? `${t.roam} · ${roamLabel}`
                : action === "sound" ? (soundOn ? t.soundOn : t.soundOff)
                  : action === "theme" ? (theme === "dark" ? t.themeDark : t.themeLight)
                    : actionLabel(action, isZh);
            const icon: GlyphName =
              action === "sound" ? (soundOn ? "sound" : "mute")
                : action === "theme" ? "theme"
                  : action === "hide" ? "hide"
                    : action;
            return (
              <IconButton
                key={action}
                label={label}
                active={active}
                touch={touchToolbar}
                onClick={() => runAction(action)}
              >
                <Glyph name={icon} />
              </IconButton>
            );
          })}
          {pet.anger >= 55 ? (
            <IconButton label={t.apologize} tone="danger" touch={touchToolbar} onClick={onApologize}>
              <Glyph name="apologize" />
            </IconButton>
          ) : null}
        </div>
      </div>

      {inlineOpen ? (
        <div
          data-pet-ui="inline-chat-wrap"
          className={isMobilePanel
            ? "pointer-events-none fixed bottom-2 left-1/2 z-[75] w-[calc(100vw-16px)] max-w-[340px] -translate-x-1/2"
            : "pointer-events-none absolute z-[75]"}
          style={isMobilePanel ? undefined : {
            left: inlineLeft,
            top: inlineTop,
            width: inlineWidth,
            transform: inlineAbove ? "translate(-50%, -100%)" : undefined,
          }}
        >
          <PetInlineChat
            open={inlineOpen}
            pet={pet}
            figure={figure}
            guest={guest}
            t={t}
            bootstrap={bootstrap}
            locale={locale}
            voiceSignal={voiceSignal}
            ttsOn={ttsOn}
            onTts={changeTts}
            onClose={() => setInlineOpen(false)}
            onStatus={setStatus}
            onExpression={onExpression}
            onQuota={onQuota}
            onPet={onPet}
            onExpand={() => { setInlineOpen(false); onOpen("chat"); }}
            onOpenPanel={(next) => { setInlineOpen(false); onOpen(next); }}
          />
          {inlineAbove && !isMobilePanel ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-[7px] left-1/2 h-3.5 w-3.5 -translate-x-1/2 rotate-45 rounded-sm border-b-2 border-r-2 border-sky-400/80 bg-sky-50/95 dark:border-sky-400/40 dark:bg-slate-950/95"
            />
          ) : null}
        </div>
      ) : null}

      {quickSlider ? (
        <div
          data-pet-ui="quick-slider"
          onPointerDown={(event) => event.stopPropagation()}
          className="pointer-events-auto absolute z-[80] rounded-2xl border border-white/70 bg-white/92 p-2 shadow-xl shadow-sky-900/10 backdrop-blur-xl dark:border-slate-700/80 dark:bg-slate-900/92"
          style={{ left: quickLeft, top: quickTop, width: quickW }}
        >
          <div className="mb-1 flex items-center gap-1.5">
            <span className="text-[10px] font-semibold text-slate-700 dark:text-slate-200">
              {quickSlider === "size" ? t.size : t.fade}
            </span>
            <span className="ml-auto text-[10px] tabular-nums text-sky-600 dark:text-sky-300">
              {quickSlider === "size" ? Math.round(userScale * 100) : Math.round(fade * 100)}%
            </span>
            <button
              type="button"
              aria-label={t.close}
              onClick={() => setQuickSlider(null)}
              className="grid h-5 w-5 place-items-center rounded-full text-slate-400 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-sky-400/10"
            >
              <Glyph name="close" />
            </button>
          </div>
          <input
            type="range"
            aria-label={quickSlider === "size" ? t.size : t.fade}
            min={quickSlider === "size" ? 50 : 40}
            max={quickSlider === "size" ? 300 : 100}
            step={1}
            value={quickSlider === "size" ? Math.round(userScale * 100) : Math.round(fade * 100)}
            onChange={(event) => {
              const value = Number(event.target.value);
              if (quickSlider === "size") changeScale(value / 100);
              else changeFade(value / 100);
            }}
            className="h-4 w-full accent-sky-500"
          />
          <p className="mt-0.5 text-[9px] leading-3 text-slate-400 dark:text-slate-500">
            {quickSlider === "size" ? t.sizeHint : t.fadeHint}
          </p>
        </div>
      ) : null}

      {menu ? (
        <div
          data-pet-ui="context-menu"
          onPointerDown={(event) => event.stopPropagation()}
          className="pointer-events-auto absolute z-50 flex items-start gap-1.5"
          style={{ left: menuLeft, top: menuTop }}
        >
          <div className="flex flex-col items-center gap-1 rounded-2xl border border-white/70 bg-white/90 p-1 shadow-xl shadow-sky-900/10 backdrop-blur-xl dark:border-slate-700/80 dark:bg-slate-900/90">
            <IconButton label={t.openSettings} touch={touchToolbar} onClick={() => runAction("settings", true)}>
              <Glyph name="settings" />
            </IconButton>
            <IconButton
              label={localPaused ? t.resume : t.pause}
              active={localPaused}
              touch={touchToolbar}
              onClick={() => {
                setLocalPaused((value) => !value);
              }}
            >
              <Glyph name={localPaused ? "play" : "pause"} />
            </IconButton>
            <IconButton label={t.hideSelf} tone="danger" touch={touchToolbar} onClick={() => runAction("hide", true)}>
              <Glyph name="hide" />
            </IconButton>
          </div>
          {hoverActions.length ? (
            <div className="grid w-[196px] grid-cols-2 gap-1 rounded-2xl border border-white/70 bg-white/90 p-1.5 shadow-xl shadow-sky-900/10 backdrop-blur-xl dark:border-slate-700/80 dark:bg-slate-900/90">
              {hoverActions.map((action) => {
                const active =
                  (action === "sound" && soundOn)
                  || (action === "theme" && theme === "dark")
                  || (action === "roam" && effectiveRoam !== "off")
                  || (action === "size" && quickSlider === "size")
                  || (action === "fade" && quickSlider === "fade");
                return (
                  <button
                    key={action}
                    type="button"
                    onClick={() => runAction(action, true)}
                    className={`flex items-center gap-1.5 rounded-xl text-left transition ${
                      touchToolbar ? "px-2.5 py-2.5 text-[11px]" : "px-2 py-1.5 text-[10px]"
                    } ${
                      active
                        ? "bg-sky-500 text-white"
                        : "text-slate-600 hover:bg-sky-50 hover:text-sky-600 dark:text-slate-300 dark:hover:bg-sky-400/10"
                    }`}
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-lg bg-black/5 dark:bg-white/10">
                      <Glyph name={action} />
                    </span>
                    <span className="truncate">{actionLabel(action, isZh)}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {open ? (
        isMobilePanel ? (
          <div data-pet-ui="mobile-panel" className="pointer-events-auto fixed inset-x-2 bottom-2 z-40 h-[min(78dvh,560px)] max-h-[calc(100dvh-16px)] overflow-hidden rounded-[26px] border border-white/70 bg-gradient-to-b from-white/95 via-white/90 to-sky-50/90 shadow-[0_18px_50px_-18px_rgba(14,116,144,0.35)] backdrop-blur-xl dark:border-slate-700/80 dark:from-slate-900/95 dark:via-slate-900/90 dark:to-slate-950/95">
            {panel}
          </div>
        ) : (
          <div
            data-pet-ui="panel"
            className="pointer-events-auto absolute z-40 overflow-hidden rounded-[26px] border border-white/70 bg-gradient-to-b from-white/95 via-white/90 to-sky-50/90 shadow-[0_18px_50px_-18px_rgba(14,116,144,0.35)] backdrop-blur-xl dark:border-slate-700/80 dark:from-slate-900/95 dark:via-slate-900/90 dark:to-slate-950/95"
            style={{ left: panelLeft, top: panelTop, width: PANEL_W, height: PANEL_H }}
          >
            {panel}
          </div>
        )
      ) : null}
    </div>
  );
}
