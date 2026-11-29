/**
 * Coopanion 身体会通过 `sfx.play(name, kind)` 要求音效。
 *
 * 上游桌面端用一整套音频文件；网页端不值得为几声短效果加载资源，
 * 这里用 WebAudio 合成短音，保留「摸头有回应、拖拽有声音、落地有闷响」
 * 的反馈层级。首次用户手势时才创建 AudioContext。
 */

type ToneKind = "sine" | "triangle" | "square" | "sawtooth";

export type PetSfx = {
  play: (name: string, kind?: string, ...args: unknown[]) => void;
  setEnabled: (on: boolean) => void;
  isEnabled: () => boolean;
  unlock: () => void;
  dispose: () => void;
};

function tone(ctx: AudioContext, freq: number, duration: number, type: ToneKind, gain = 0.04, slide = 0) {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  const now = ctx.currentTime;
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(30, freq), now);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), now + duration);
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.exponentialRampToValueAtTime(gain, now + Math.min(0.018, duration / 2));
  amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

function burst(ctx: AudioContext, duration: number, gain = 0.025) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
  }
  const source = ctx.createBufferSource();
  const amp = ctx.createGain();
  amp.gain.value = gain;
  source.buffer = buffer;
  source.connect(amp);
  amp.connect(ctx.destination);
  source.start();
}

export function createPetSfx(enabled = true): PetSfx {
  let ctx: AudioContext | null = null;
  let on = enabled;
  let unlocked = false;

  function context(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!ctx) {
      const Ctor = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    return ctx;
  }

  function play(name: string, kind = "") {
    if (!on || !unlocked) return;
    const c = context();
    if (!c || c.state === "suspended") return;
    const touch = kind === "touch";
    switch (name) {
      case "tick":
      case "look":
        tone(c, 720, 0.035, "sine", touch ? 0.05 : 0.025, 80);
        break;
      case "nod":
      case "shake":
        tone(c, 520, 0.04, "triangle", 0.03, -40);
        break;
      case "step":
        tone(c, 260, 0.045, "triangle", 0.018, 60);
        break;
      case "jump":
      case "whoosh":
        tone(c, 360, 0.16, "sine", 0.025, 420);
        break;
      case "land":
        tone(c, 120, 0.14, "triangle", 0.045, -40);
        burst(c, 0.06, 0.02);
        break;
      case "grab":
      case "poke":
        tone(c, 380, 0.07, "triangle", 0.04, 120);
        break;
      case "purr":
        tone(c, 210, 0.22, "sine", 0.025, 18);
        break;
      case "surprised":
      case "squeak":
        tone(c, 880, 0.08, "sine", 0.035, 260);
        break;
      case "snore":
        tone(c, 140, 0.35, "sine", 0.018, -18);
        break;
      case "chirps":
        tone(c, 640, 0.06, "sine", 0.02, 180);
        break;
      default:
        tone(c, 480, 0.05, "sine", 0.018, 40);
        break;
    }
  }

  return {
    play,
    setEnabled(next) { on = next; },
    isEnabled() { return on; },
    unlock() {
      unlocked = true;
      const c = context();
      if (!c) return;
      if (c.state === "suspended") void c.resume().catch(() => undefined);
    },
    dispose() {
      if (ctx) void ctx.close().catch(() => undefined);
      ctx = null;
    },
  };
}
