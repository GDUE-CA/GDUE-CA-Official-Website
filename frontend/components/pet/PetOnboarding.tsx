"use client";

/**
 * 首次进入时的初始化向导。
 *
 * 和 Coopanion 的启动引导对齐：先打招呼、选相处方式和走动频率；
 * 称呼直接读账号昵称，不再让用户输入名字。
 */
import { useState } from "react";
import { petFrame } from "@/lib/pet/assets";
import type { PetPrefs } from "@/lib/pet/prefs";
import { CoopanionStage } from "./CoopanionStage";

export type PetOnboardingPrefs = PetPrefs;

type Props = {
  nickname: string;
  locale: string;
  onDone: (prefs: PetOnboardingPrefs) => void;
  onSkip: () => void;
};

const COPY = {
  zh: {
    step: "第 {n} 步 / 共 2 步",
    hello: "你好，{name}",
    intro: "我是大肥鱼，从今天起住在官网的角落里。以后我就直接叫你「{name}」，不用再告诉我一遍。",
    next: "继续",
    skip: "先随便看看",
    personaTitle: "你希望我怎么陪你？",
    persona: [
      { key: "gentle", label: "温柔一点", desc: "慢慢说话，先听你讲" },
      { key: "lively", label: "活泼一点", desc: "多接话，偶尔冒个泡" },
      { key: "deadpan", label: "有点毒舌", desc: "嘴上不饶人，但会记得你" },
    ],
    walkTitle: "我平时多久走动一次？",
    walk: [
      { key: "calm", label: "安静待着", desc: "大部分时间待在角落" },
      { key: "normal", label: "偶尔走走", desc: "过一会儿换个位置" },
      { key: "lively", label: "经常溜达", desc: "像 QQ 宠物一样到处跑" },
    ],
    finish: "开始和它相处",
    note: "之后在设置里可以改，也可以直接跟它说。",
  },
  en: {
    step: "Step {n} of 2",
    hello: "Hi, {name}",
    intro: "I'm Big Fish, and I'll be living in the corner of this site. I'll call you “{name}” from now on — no need to tell me again.",
    next: "Continue",
    skip: "Just browse",
    personaTitle: "How should I keep you company?",
    persona: [
      { key: "gentle", label: "Gentle", desc: "Slow talks, listens first" },
      { key: "lively", label: "Lively", desc: "Chatty, pops up often" },
      { key: "deadpan", label: "A bit sharp", desc: "Teases you, but remembers" },
    ],
    walkTitle: "How often should I wander?",
    walk: [
      { key: "calm", label: "Stay put", desc: "Mostly in one corner" },
      { key: "normal", label: "Sometimes", desc: "Moves now and then" },
      { key: "lively", label: "Often", desc: "Roams like a QQ pet" },
    ],
    finish: "Start hanging out",
    note: "You can change this in Settings later, or just tell me.",
  },
} as const;

export function PetOnboarding({ nickname, locale, onDone, onSkip }: Props) {
  const copy = locale.toLowerCase().startsWith("zh") ? COPY.zh : COPY.en;
  const safeName = nickname.trim() || (copy === COPY.zh ? "你" : "you");
  const [step, setStep] = useState<0 | 1>(0);
  const [persona, setPersona] = useState<PetOnboardingPrefs["persona"]>("gentle");
  const [walk, setWalk] = useState<PetOnboardingPrefs["walk"]>("normal");

  return (
    <div
      data-pet-block="onboarding"
      className="pointer-events-auto fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/25 p-4 backdrop-blur-[3px]"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={copy.hello.replace("{name}", safeName)}
        className="relative w-full max-w-[380px] overflow-hidden rounded-[28px] border border-white/70 bg-gradient-to-b from-white/95 via-white/90 to-sky-50/90 p-5 shadow-[0_30px_90px_-30px_rgba(8,47,73,0.55)] dark:border-slate-700/80 dark:from-slate-900/95 dark:via-slate-900/90 dark:to-slate-950/95"
      >
        <div className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-sky-300/25 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-16 -left-10 h-36 w-36 rounded-full bg-violet-300/20 blur-2xl" />

        <div className="relative">
          <div className="flex items-center justify-between text-[10px] font-semibold tracking-wide text-slate-400">
            <span>{copy.step.replace("{n}", String(step + 1))}</span>
            <button
              type="button"
              onClick={onSkip}
              className="rounded-full px-2 py-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
            >
              {copy.skip}
            </button>
          </div>

          {step === 0 ? (
            <div className="mt-2">
              <div className="relative mx-auto mt-1 flex h-[150px] w-[170px] items-end justify-center">
                <div className="absolute inset-x-4 bottom-2 h-16 rounded-full bg-sky-300/30 blur-2xl" />
                <CoopanionStage
                  expression="idle"
                  anger={0}
                  open
                  paused={false}
                  bubble=""
                  scheme="deepseek-maid"
                  contained
                  startX={85}
                  startY={148}
                  scale={0.44}
                  fallbackSrc={petFrame("big-fish", "idle")}
                  alt="Coopanion Big Fish"
                  onPat={() => {}}
                />
              </div>
              <h2 className="mt-2 text-[19px] font-semibold tracking-tight text-slate-900 dark:text-white">
                {copy.hello.replace("{name}", safeName)}
              </h2>
              <p className="mt-2 text-[12px] leading-6 text-slate-500 dark:text-slate-300">
                {copy.intro.replace("{name}", safeName)}
              </p>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="mt-5 w-full rounded-2xl bg-sky-500 py-2.5 text-[12px] font-semibold text-white shadow-lg shadow-sky-500/25 transition hover:bg-sky-600"
              >
                {copy.next}
              </button>
            </div>
          ) : (
            <div className="mt-2">
              <h2 className="text-[16px] font-semibold tracking-tight text-slate-900 dark:text-white">
                {copy.personaTitle}
              </h2>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {copy.persona.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setPersona(item.key)}
                    className={`rounded-2xl border px-2 py-2.5 text-left transition ${
                      persona === item.key
                        ? "border-sky-400 bg-sky-50 text-sky-700 shadow-sm dark:border-sky-400/60 dark:bg-sky-400/10 dark:text-sky-200"
                        : "border-slate-200/80 bg-white/60 text-slate-600 hover:border-sky-200 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-300"
                    }`}
                  >
                    <div className="text-[11px] font-semibold">{item.label}</div>
                    <div className="mt-1 text-[9px] leading-4 opacity-70">{item.desc}</div>
                  </button>
                ))}
              </div>

              <h2 className="mt-5 text-[16px] font-semibold tracking-tight text-slate-900 dark:text-white">
                {copy.walkTitle}
              </h2>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {copy.walk.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setWalk(item.key)}
                    className={`rounded-2xl border px-2 py-2.5 text-left transition ${
                      walk === item.key
                        ? "border-violet-400 bg-violet-50 text-violet-700 shadow-sm dark:border-violet-400/60 dark:bg-violet-400/10 dark:text-violet-200"
                        : "border-slate-200/80 bg-white/60 text-slate-600 hover:border-violet-200 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-300"
                    }`}
                  >
                    <div className="text-[11px] font-semibold">{item.label}</div>
                    <div className="mt-1 text-[9px] leading-4 opacity-70">{item.desc}</div>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onDone({ persona, walk })}
                className="mt-5 w-full rounded-2xl bg-slate-900 py-2.5 text-[12px] font-semibold text-white shadow-lg shadow-slate-900/20 transition hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-600"
              >
                {copy.finish}
              </button>
              <p className="mt-2 text-center text-[9px] text-slate-400">{copy.note}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
