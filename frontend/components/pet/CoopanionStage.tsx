"use client";

/**
 * Coopanion 的大肥鱼身体渲染层。
 *
 * 上游：https://github.com/Pal-AI-Lab/Coopanion
 * 这里只接入 `web/kit` 的动作/表情模拟和 `web/whale` 的大肥鱼本体；
 * 不接入 Electron 宿主、Coo 形象、电脑操作和本地语音识别。
 * 原始文件在 `public/coopanion/`。
 *
 * 关键：舞台是整页大小，不是宠物卡片内部的小窗口。大肥鱼用 Coopanion
 * 自己的 free roam / 拖拽 / 抛掷物理在整个视口里走，面板和工具栏只是
 * 根据 `onPose` 回报的脚底坐标贴在它旁边。
 */
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { PetSfx } from "@/lib/pet/sfx";

type Point = { x: number; y: number; t?: number };

type CoopanionCtl = {
  setExpr: (name: string, seconds?: number) => void;
  talk: () => void;
  setListening: (on: boolean) => void;
  setThinking: (on: boolean) => void;
  setRoam: (mode: string) => void;
  stopWalk: () => void;
  walkTo: (x: number, run?: boolean, walkId?: unknown, y?: number) => boolean;
  step: (dt: number) => void;
  render: () => void;
  resize: () => void;
  pointerDown: (p: Point) => boolean;
  pointerMove: (p: Point) => string | void;
  pointerUp: (p?: Point) => void;
  pointerLeave: () => void;
  hitPet: (p: Point) => boolean;
  layout: () => { bubble: { x: number; y: number } };
  bounds: { minX: number; maxX: number; minY: number; floorY: number };
  figure?: { dispose?: () => void; setSkin?: (skin: string) => void };
  pet: {
    mode: string;
    status?: string | null;
    x?: number;
    y?: number;
    gy?: number;
    target?: number;
    xf?: { AX: number; AY: number; kx: number };
  };
};

export type CoopanionPose = {
  x: number;
  y: number;
  scale: number;
  mode: string;
  /** 头顶气泡锚点，跟 Coopanion 身体自己算的头部位置走。 */
  anchorX?: number;
  anchorY?: number;
  /** 身体实际渲染包围盒（视口坐标）。面板/工具栏用它贴边，避免只靠逻辑坐标。 */
  body?: { left: number; top: number; right: number; bottom: number };
};
export type CoopanionFigure = "big-fish" | "claude";

type Props = {
  expression: string;
  anger: number;
  open: boolean;
  paused: boolean;
  bubble: string;
  /** 身体状态：thinking / work / listen，由面板同步给身体。 */
  status?: "think" | "work" | "listen" | null;
  /** 面板/输入卡打开时为 true，身体暂停自由走动。 */
  dialogOpen?: boolean;
  /** Coopanion 身体音效；不传则静音。 */
  sfx?: PetSfx;
  /** 形象：大肥鱼走 whale 包；Claude 娘走 gpt-claude 包。 */
  figure?: CoopanionFigure;
  scheme?: string;
  /** Coopanion 漫游模式：calm / free / off。 */
  roam?: "calm" | "free" | "off";
  /** 初始脚底位置，单位是视口像素。 */
  startX: number;
  startY: number;
  /** 大肥鱼整体缩放；桌面端 0.62 左右。 */
  scale?: number;
  /** 身体透明度，只作用在舞台里的身体，不影响气泡/菜单。 */
  fade?: number;
  /** 手机端在身体上方预留的像素，保证回复气泡仍在头顶而不是被挤到左侧。 */
  topMargin?: number;
  /** 嵌在初始化预览框里时用 absolute 舞台，不铺满整页。 */
  contained?: boolean;
  /** 外部归位目标：位置被重置时让大肥鱼自己走过去。 */
  goal?: { x: number; y: number } | null;
  fallbackSrc: string;
  alt: string;
  /** 鼠标是否停在身体上；工具栏据此显示/收起。 */
  onHover?: (over: boolean) => void;
  onPat: () => void;
  onPose?: (pose: CoopanionPose) => void;
  /** 右键点在身体上：给出视口坐标，菜单由 PetCard 画。 */
  onContextMenu?: (point: { x: number; y: number }) => void;
  /** 双击身体；是否真的打开聊天由外层偏好决定。 */
  onDoubleClick?: () => void;
};

/** 现有桌宠状态词 → Coopanion 表情词。 */
export function coopanionFaceFor(expression: string, anger: number): string {
  if (anger >= 90) return "angry";
  if (anger >= 55) return "pout";
  switch (expression) {
    case "happy":
    case "greet":
      return "happy";
    case "pat":
    case "coaxed":
      return "love";
    case "puffed":
      return "pout";
    case "sulk":
      return "sad";
    case "redhot":
      return "angry";
    case "forgiven":
      return "shy";
    case "thinking":
      return "thinking";
    case "listening":
      return "listening";
    case "sleepy":
      return "sleepy";
    case "blink":
      return "wink";
    default:
      return "neutral";
  }
}

async function importRuntime(url: string): Promise<Record<string, unknown>> {
  // 上游是原样 ES module；浏览器直接 import，避免把 AGPL 代码打进 Next bundle。
  return import(/* webpackIgnore: true */ url) as Promise<Record<string, unknown>>;
}

function point(event: { clientX: number; clientY: number }, host: HTMLElement): Point {
  const rect = host.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top, t: performance.now() };
}

export function CoopanionStage({
  expression, anger, open, paused, bubble, status = null, dialogOpen = false, sfx, figure = "big-fish",
  scheme = "deepseek-maid", roam = "free",
  startX, startY, scale = 0.62, fade = 1, contained = false, goal, fallbackSrc, alt, onHover, onPat, onPose,
  onContextMenu, onDoubleClick, topMargin = 0,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const petGRef = useRef<SVGGElement>(null);
  const shadowRef = useRef<SVGEllipseElement>(null);
  const fxGRef = useRef<SVGGElement>(null);
  const ctlRef = useRef<CoopanionCtl | null>(null);
  const patRef = useRef(onPat);
  const poseRef = useRef(onPose);
  const hoverRef = useRef(onHover);
  const menuRef = useRef(onContextMenu);
  const dblRef = useRef(onDoubleClick);
  const sfxRef = useRef(sfx);
  const scaleRef = useRef(scale);
  const topMarginRef = useRef(topMargin);
  const lastTapAt = useRef(0);
  const touchPressPoint = useRef<{ x: number; y: number } | null>(null);
  const lastTouchPoint = useRef<{ x: number; y: number } | null>(null);
  const longPressTimer = useRef<number | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => { patRef.current = onPat; }, [onPat]);
  useEffect(() => { poseRef.current = onPose; }, [onPose]);
  useEffect(() => { hoverRef.current = onHover; }, [onHover]);
  useEffect(() => { menuRef.current = onContextMenu; }, [onContextMenu]);
  useEffect(() => { dblRef.current = onDoubleClick; }, [onDoubleClick]);
  useEffect(() => { sfxRef.current = sfx; }, [sfx]);
  useEffect(() => { scaleRef.current = scale; }, [scale]);
  useEffect(() => { topMarginRef.current = topMargin; }, [topMargin]);

  useEffect(() => {
    let alive = true;
    let raf = 0;
    let last = 0;
    let lastPose = 0;
    let ctl: CoopanionCtl | null = null;
    let cleanupPointer: (() => void) | null = null;
    let syncViewport: (() => void) | null = null;
    let resizeObserver: ResizeObserver | null = null;

    async function boot() {
      const host = hostRef.current;
      const petG = petGRef.current;
      const shadowEl = shadowRef.current;
      const fxG = fxGRef.current;
      if (!host || !petG || !shadowEl || !fxG) return;

      try {
        const kit = await importRuntime("/coopanion/kit/body.js");
        const createPet = kit.createPet as (
          els: { petG: SVGGElement; shadowEl: SVGEllipseElement; fxG: SVGGElement },
          opts: Record<string, unknown>,
        ) => CoopanionCtl;
        let figureObject: { dispose?: () => void } | null = null;
        if (figure === "claude") {
          const pack = await importRuntime("/coopanion/gpt-claude/figure.js");
          const createClaudeFigure = pack.createClaudeFigure as (
            base?: URL,
            opts?: Record<string, unknown>,
          ) => Promise<{ dispose?: () => void }>;
          figureObject = await createClaudeFigure(
            new URL("/coopanion/gpt-claude/", window.location.origin),
          );
        } else {
          const whale = await importRuntime("/coopanion/whale/figure.js");
          const createWhaleFigure = whale.createWhaleFigure as (
            base?: URL,
            opts?: Record<string, unknown>,
          ) => Promise<{ dispose?: () => void }>;
          figureObject = await createWhaleFigure(undefined, { scheme });
        }

        if (!alive) {
          figureObject?.dispose?.();
          return;
        }
        if (!figureObject) throw new Error("figure pack did not load");

        let lastPointerWasTouch = false;
        const clearLongPress = () => {
          if (longPressTimer.current !== undefined) {
            window.clearTimeout(longPressTimer.current);
            longPressTimer.current = undefined;
          }
          touchPressPoint.current = null;
        };
        // 触屏没有 dblclick：两次轻点（间隔 < 320ms）直接当作双击打开聊天，
        // 单击仍然交给 Coopanion 自己的戳一戳。
        const handlePetTouch = () => {
          const now = performance.now();
          patRef.current();
          if (lastPointerWasTouch && now - lastTapAt.current < 320) {
            lastTapAt.current = 0;
            dblRef.current?.();
          } else {
            lastTapAt.current = now;
          }
        };

        const bounds = () => {
          const rect = host.getBoundingClientRect();
          return {
            W: Math.max(1, rect.width),
            H: Math.max(1, rect.height),
            floorY: Math.max(1, rect.height - 8),
            S: scaleRef.current,
            topMargin: topMarginRef.current,
          };
        };

        ctl = createPet(
          { petG, shadowEl, fxG },
          {
            figure: figureObject,
            sfx: sfxRef.current,
            roam: open || paused ? "off" : roam,
            enter: "drop",
            ground: "free",
            startFacing: 1,
            startX,
            startY,
            bounds,
            onEvent: (kind: string, detail?: { kind?: string }) => {
              if (kind === "touch" && (detail?.kind === "pet" || detail?.kind === "poke")) {
                handlePetTouch();
              }
            },
          },
        );
        ctlRef.current = ctl;
        ctl.resize();
        ctl.render();
        setReady(true);

        // 舞台边界永远取当前浏览器窗口：拖 Windows 窗口、分屏、旋转屏幕、
        // 安卓分屏都会改变宿主尺寸，必须让 Coopanion 重新量一次并把自己夹回窗口内，
        // 否则缩小窗口后桌宠会留在原来的大坐标上，直接跑到视野外。
        const sync = () => {
          const current = ctlRef.current;
          if (!current) return;
          current.resize();
          current.render();
        };
        syncViewport = sync;
        window.addEventListener("resize", sync);
        window.addEventListener("orientationchange", sync);
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(sync);
          resizeObserver.observe(host);
        }

        // 整页舞台是 pointer-events:none，空白处必须让点击穿透给页面；
        // 所以命中测试放在 window 捕获阶段，只有真的点到鱼时才拦下事件。
        let held = false;
        // 触屏上身体是 SVG，透明处会穿透到页面文字；只要落点在身体包围盒里，
        // 就暂时锁住页面选区，并在 touchstart 阶段拦下 WebKit 的长按选词。
        let guarding = false;
        let guardTimer: number | undefined;
        const bodyContains = (clientX: number, clientY: number, pad = 10) => {
          const rect = petG.getBoundingClientRect();
          if (!rect.width || !rect.height) return false;
          return clientX >= rect.left - pad && clientX <= rect.right + pad
            && clientY >= rect.top - pad && clientY <= rect.bottom + pad;
        };
        // 桌宠的命中测试在 window 捕获阶段按坐标做，能盖过页面按钮；
        // 但这也会穿透到弹窗遮罩上。凡是标记了 data-pet-block 的顶层弹窗，
        // 点击必须交给弹窗本身，桌宠不再抢占该点。
        const blockedByTopLayer = (clientX: number, clientY: number) => {
          const top = document.elementFromPoint(clientX, clientY);
          return top instanceof Element
            && !host.contains(top)
            && Boolean(top.closest("[data-pet-block]"));
        };
        const setSelectGuard = () => {
          if (guarding) return;
          guarding = true;
          document.documentElement.style.userSelect = "none";
          document.documentElement.style.setProperty("-webkit-user-select", "none");
          document.body.style.setProperty("-webkit-user-select", "none");
        };
        const clearSelectGuard = () => {
          if (guardTimer !== undefined) {
            window.clearTimeout(guardTimer);
            guardTimer = undefined;
          }
          if (!guarding) return;
          guarding = false;
          document.documentElement.style.userSelect = "";
          document.documentElement.style.removeProperty("-webkit-user-select");
          document.body.style.removeProperty("-webkit-user-select");
        };
        const releaseSelectGuard = () => {
          if (guardTimer !== undefined) window.clearTimeout(guardTimer);
          // 等本次 pointerup 派生的 click 走完再解锁，避免穿透成一次页面点击。
          guardTimer = window.setTimeout(clearSelectGuard, 0);
        };
        const selectStartGauntlet = (event: Event) => {
          if (guarding) event.preventDefault();
        };
        const clickGauntlet = (event: MouseEvent) => {
          if (!guarding) return;
          event.preventDefault();
          event.stopImmediatePropagation();
        };
        const touchStartGauntlet = (event: TouchEvent) => {
          // 真正按住身体时，pointerdown 已经 preventDefault 并开始拖拽；
          // 这里不能再取消 touchstart，否则部分浏览器会吞掉后续 pointerup，戳一戳变成拖拽。
          if (held) return;
          const touch = event.touches[0];
          if (!touch) return;
          if (blockedByTopLayer(touch.clientX, touch.clientY)) return;
          const target = event.target;
          if (target instanceof Element && target.closest("[data-pet-ui]")) return;
          if (!bodyContains(touch.clientX, touch.clientY, 14)) return;
          event.preventDefault();
          setSelectGuard();
        };
        const touchEndGauntlet = () => releaseSelectGuard();
        const touchMoveGauntlet = (event: TouchEvent) => {
          // 从身体上开始拖动时锁住页面滚动与选区拖拽；松手后立即恢复。
          if (guarding) event.preventDefault();
        };
        const down = (event: PointerEvent) => {
          if (!alive || !ctl || event.button !== 0 || !event.isPrimary) return;
          sfxRef.current?.unlock();
          if (blockedByTopLayer(event.clientX, event.clientY)) return;
          const target = event.target;
          if (contained && target instanceof Node && !host.contains(target)) return;
          if (target instanceof Element && target.closest("[data-pet-ui]")) return;
          const touch = event.pointerType === "touch" || event.pointerType === "pen";
          const inBody = touch && bodyContains(event.clientX, event.clientY);
          // 触屏落在身体包围盒里就优先归桌宠：即使身体正压在页面按钮/文字上，
          // 也不把事件让给下层页面，避免一点桌宠就选中了整页文字或误触按钮。
          if (inBody) {
            event.preventDefault();
            event.stopImmediatePropagation();
            setSelectGuard();
          } else if (target instanceof Element && target.closest("button, a, input, textarea, select, label")) {
            return;
          }
          const stagePoint = point(event, host);
          lastPointerWasTouch = touch;
          if (lastPointerWasTouch) lastTouchPoint.current = stagePoint;
          const hit = ctl.pointerDown(stagePoint);
          if (!hit) return;
          held = true;
          event.preventDefault();
          event.stopImmediatePropagation();
          clearLongPress();
          if (!lastPointerWasTouch) return;
          touchPressPoint.current = { x: event.clientX, y: event.clientY };
          // 长按身体等价于右键：在按下的位置打开桌宠菜单，不打断页面滚动。
          longPressTimer.current = window.setTimeout(() => {
            longPressTimer.current = undefined;
            touchPressPoint.current = null;
            menuRef.current?.({ x: event.clientX, y: event.clientY });
            if (navigator.vibrate) navigator.vibrate(10);
          }, 560);
        };
        const move = (event: PointerEvent) => {
          if (!alive || !ctl) return;
          if (!held && blockedByTopLayer(event.clientX, event.clientY)) {
            document.body.style.cursor = "";
            return;
          }
          const target = event.target;
          if (contained && target instanceof Node && !host.contains(target)) return;
          if (!held && target instanceof Element && target.closest("button, a, input, textarea, select, label, [data-pet-ui]")) {
            document.body.style.cursor = "";
            return;
          }
          const stagePoint = point(event, host);
          if (event.pointerType === "touch" || event.pointerType === "pen") lastTouchPoint.current = stagePoint;
          if (touchPressPoint.current && Math.hypot(event.clientX - touchPressPoint.current.x, event.clientY - touchPressPoint.current.y) > 10) {
            clearLongPress();
          }
          const cursor = ctl.pointerMove(stagePoint);
          hoverRef.current?.(cursor === "grab" || cursor === "grabbing");
          if (held && cursor === "grabbing") {
            event.preventDefault();
            event.stopImmediatePropagation();
          }
          document.body.style.cursor = cursor || "";
        };
        const up = (event: PointerEvent) => {
          if (!alive || !ctl) return;
          clearLongPress();
          // iPad Safari 的 pointerup 偶尔给 0,0；用最后一次 touch 位置兜底，
          // 否则松手时身体会被丢到左上角，工具栏留在旧位置看起来像卡死。
          const stagePoint = lastPointerWasTouch
            && event.clientX === 0 && event.clientY === 0 && lastTouchPoint.current
            ? { ...lastTouchPoint.current, t: performance.now() }
            : point(event, host);
          ctl.pointerUp(stagePoint);
          lastTouchPoint.current = null;
          document.body.style.cursor = "";
          if (held) {
            held = false;
            event.preventDefault();
            event.stopImmediatePropagation();
          }
          lastPointerWasTouch = false;
          releaseSelectGuard();
        };
        const leave = () => {
          clearLongPress();
          ctl?.pointerLeave();
          hoverRef.current?.(false);
        };
        const contextMenu = (event: MouseEvent) => {
          if (!alive || !ctl) return;
          if (blockedByTopLayer(event.clientX, event.clientY)) return;
          // 长按桌宠时 Safari 可能先弹系统选词菜单；桌宠自己的长按菜单优先。
          if (guarding) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const target = event.target;
          if (target instanceof Element && target.closest("button, a, input, textarea, select, label, [data-pet-ui]")) return;
          if (!ctl.hitPet(point(event, host))) return;
          event.preventDefault();
          event.stopPropagation();
          menuRef.current?.({ x: event.clientX, y: event.clientY });
        };
        const doubleClick = (event: MouseEvent) => {
          if (!alive || !ctl) return;
          if (blockedByTopLayer(event.clientX, event.clientY)) return;
          const target = event.target;
          if (target instanceof Element && target.closest("button, a, input, textarea, select, label, [data-pet-ui]")) return;
          if (!ctl.hitPet(point(event, host))) return;
          event.preventDefault();
          dblRef.current?.();
        };
        window.addEventListener("pointerdown", down, true);
        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", up, true);
        window.addEventListener("pointercancel", up, true);
        window.addEventListener("contextmenu", contextMenu, true);
        window.addEventListener("dblclick", doubleClick, true);
        window.addEventListener("selectstart", selectStartGauntlet, true);
        window.addEventListener("click", clickGauntlet, true);
        window.addEventListener("touchstart", touchStartGauntlet, { capture: true, passive: false });
        window.addEventListener("touchmove", touchMoveGauntlet, { capture: true, passive: false });
        window.addEventListener("touchend", touchEndGauntlet, true);
        window.addEventListener("touchcancel", touchEndGauntlet, true);
        window.addEventListener("blur", leave);
        document.documentElement.addEventListener("mouseleave", leave);
        cleanupPointer = () => {
          clearLongPress();
          window.removeEventListener("pointerdown", down, true);
          window.removeEventListener("pointermove", move, true);
          window.removeEventListener("pointerup", up, true);
          window.removeEventListener("pointercancel", up, true);
          window.removeEventListener("contextmenu", contextMenu, true);
          window.removeEventListener("dblclick", doubleClick, true);
          window.removeEventListener("selectstart", selectStartGauntlet, true);
          window.removeEventListener("click", clickGauntlet, true);
          window.removeEventListener("touchstart", touchStartGauntlet, true);
          window.removeEventListener("touchmove", touchMoveGauntlet, true);
          window.removeEventListener("touchend", touchEndGauntlet, true);
          window.removeEventListener("touchcancel", touchEndGauntlet, true);
          window.removeEventListener("blur", leave);
          document.documentElement.removeEventListener("mouseleave", leave);
          clearSelectGuard();
          document.body.style.cursor = "";
        };

        last = performance.now();
        const frame = (now: number) => {
          if (!alive || !ctl) return;
          const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
          last = now;
          ctl.step(dt);
          ctl.render();

          const xf = ctl.pet.xf;
          if (xf && now - lastPose > 80) {
            lastPose = now;
            const s = Math.max(0.1, Math.abs(xf.kx));
            // 拖拽时 Coopanion 的锚点在后颈（AY 是手的位置），面板/工具栏要跟脚底。
            const feetY = ctl.pet.mode === "drag" ? xf.AY + 220 * s * 1.09 : xf.AY;
            const head = ctl.layout().bubble;
            const bodyRect = petG.getBoundingClientRect();
            poseRef.current?.({
              x: xf.AX,
              y: feetY,
              scale: s,
              mode: ctl.pet.mode,
              anchorX: head.x,
              anchorY: head.y,
              body: bodyRect.width > 0 && bodyRect.height > 0
                ? { left: bodyRect.left, top: bodyRect.top, right: bodyRect.right, bottom: bodyRect.bottom }
                : undefined,
            });
          }

          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
      } catch (error) {
        console.warn("[pet] Coopanion body failed to load", error);
        if (alive) setFailed(true);
      }
    }

    void boot();

    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      cleanupPointer?.();
      if (syncViewport) {
        window.removeEventListener("resize", syncViewport);
        window.removeEventListener("orientationchange", syncViewport);
      }
      resizeObserver?.disconnect();
      ctl?.figure?.dispose?.();
      ctlRef.current = null;
    };
    // boot 只跑一次；换 scheme 会重建整个身体。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const ctl = ctlRef.current;
    if (!ctl) return;
    ctl.setRoam(open || paused || dialogOpen ? "off" : roam);
    if (open || paused || dialogOpen) ctl.stopWalk();
  }, [open, paused, dialogOpen, roam]);

  useEffect(() => {
    const ctl = ctlRef.current;
    if (!ctl) return;
    ctl.resize();
    // 放大后站得太靠边会被视口裁掉，按新尺寸把脚底点收回舞台内。
    if (typeof ctl.pet.x === "number") {
      const x = Math.min(Math.max(ctl.pet.x, ctl.bounds.minX), ctl.bounds.maxX);
      ctl.pet.x = x;
      if (typeof ctl.pet.target === "number") ctl.pet.target = x;
    }
    ctl.render();
  }, [scale, topMargin, ready]);

  useEffect(() => {
    const ctl = ctlRef.current;
    if (!ctl) return;
    ctl.pet.status = status ?? null;
  }, [status, ready]);

  useEffect(() => {
    const ctl = ctlRef.current;
    if (!ctl || !goal) return;
    ctl.walkTo(goal.x, false, "reset", goal.y);
  }, [goal, ready]);

  useEffect(() => {
    const ctl = ctlRef.current;
    if (!ctl) return;
    const face = coopanionFaceFor(expression, anger);
    ctl.setListening(face === "listening");
    ctl.setThinking(face === "thinking");
    ctl.setExpr(face, face === "wink" ? 0.28 : undefined);
  }, [expression, anger, ready]);

  useEffect(() => {
    const ctl = ctlRef.current;
    if (!ctl || !bubble) return;
    ctl.talk();
  }, [bubble, ready]);

  return (
    <div
      ref={hostRef}
      data-pet-body="coopanion"
      style={{ opacity: fade }}
      className={contained
        ? "pointer-events-auto absolute inset-0 h-full w-full touch-none overflow-hidden"
        : "pointer-events-none fixed inset-0 h-screen w-screen touch-none overflow-hidden"}
    >
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        aria-hidden="true"
      >
        <ellipse ref={shadowRef} className="pet-shadow" cx="0" cy="0" rx="0" ry="0" />
        <g
          ref={petGRef}
          style={{
            pointerEvents: "auto",
            touchAction: "none",
            WebkitTouchCallout: "none",
            userSelect: "none",
          } as CSSProperties}
        />
        <g ref={fxGRef} className="pointer-events-none" />
      </svg>
      {!ready || failed ? (
        <img
          src={fallbackSrc}
          alt={alt}
          draggable={false}
          className="pointer-events-none absolute bottom-6 right-6 max-h-[232px] max-w-[250px] object-contain opacity-90"
        />
      ) : null}
    </div>
  );
}
