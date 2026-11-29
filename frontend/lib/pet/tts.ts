/**
 * 桌宠朗读：浏览器自带的 Web Speech，不引入云端 TTS。
 *
 * 和 Coopanion 一样，朗读只念桌宠自己的回复；用户消息、提示、错误不念。
 * 浏览器没有语音合成时静默降级，不影响聊天。
 */

type SpeakOptions = {
  lang?: string;
  rate?: number;
  pitch?: number;
};

export type PetTts = {
  setEnabled: (on: boolean) => void;
  isEnabled: () => boolean;
  speak: (text: string, options?: SpeakOptions) => void;
  stop: () => void;
  dispose: () => void;
};

function synth(): SpeechSynthesis | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  return window.speechSynthesis;
}

export function createPetTts(enabled = false): PetTts {
  let on = enabled;
  let current: SpeechSynthesisUtterance | null = null;

  const stop = () => {
    current = null;
    const api = synth();
    if (!api) return;
    try {
      api.cancel();
    } catch {
      // 某些浏览器在页面隐藏时 cancel 会抛，忽略即可。
    }
  };

  const speak = (text: string, options: SpeakOptions = {}) => {
    if (!on) return;
    const clean = text.trim();
    if (!clean) return;
    const api = synth();
    if (!api) return;
    stop();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = options.lang ?? "zh-CN";
    utterance.rate = options.rate ?? 1.02;
    utterance.pitch = options.pitch ?? 1.05;
    const voices = api.getVoices();
    const match = voices.find((voice) => voice.lang?.toLowerCase().startsWith(utterance.lang.toLowerCase().slice(0, 2)));
    if (match) utterance.voice = match;
    utterance.onend = () => {
      if (current === utterance) current = null;
    };
    utterance.onerror = () => {
      if (current === utterance) current = null;
    };
    current = utterance;
    try {
      api.speak(utterance);
    } catch {
      current = null;
    }
  };

  return {
    setEnabled(next) {
      on = next;
      if (!next) stop();
    },
    isEnabled: () => on,
    speak,
    stop,
    dispose: stop,
  };
}
