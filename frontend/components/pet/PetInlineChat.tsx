"use client";

/**
 * 头顶内联对话卡，照 Coopanion 的 `bubble.talk`：
 *
 * - 输入框直接长在桌宠头顶，不再先开一个 360×540 的整页聊天面板；
 * - 支持最多 4 张图片、粘贴/拖入、图片托盘；
 * - 回复按字吐出，等待时有进度条，回复中再发会排队；
 * - 空对话给 3 个编号快捷问法（ask 选项）；
 * - 游客弹出确认卡，额度用完弹出额度确认卡；
 * - 浏览器 TTS 念回复，Web Speech 收音直入；
 * - 展开按钮才进入完整聊天面板看历史。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  chatFallback,
  fetchConversations,
  newConversation,
  streamPetChat,
  type Pet,
  type PetBootstrap,
  type PetConversation,
  type PetImageInput,
  type PetAsk,
  type PetConfirm,
  type Quota,
} from "@/lib/api/pet";
import {
  BOX_IMAGES, IMAGE_MIMES, PetImageError, fitImage, type PetImageAttachment,
} from "@/lib/pet/images";
import { petAllowedOnPath } from "@/lib/pet/access";
import { petStrings } from "@/lib/pet/strings";
import { createPetTts, type PetTts } from "@/lib/pet/tts";

type Strings = ReturnType<typeof petStrings>;
type ChatStatus = "think" | "listen" | "work";

type Props = {
  open: boolean;
  pet: Pet;
  figure: "big-fish" | "claude";
  guest: boolean;
  t: Strings;
  bootstrap: PetBootstrap;
  locale: string;
  voiceSignal: number;
  ttsOn: boolean;
  onTts: (on: boolean) => void;
  onClose: () => void;
  onStatus: (status: { kind: ChatStatus; text: string } | null) => void;
  onExpression: (expression: string, ms?: number) => void;
  onQuota: (quota: Quota) => void;
  onPet: (pet: Pet) => void;
  onExpand: () => void;
  onOpenPanel: (tab: "quota") => void;
};

type QueuedSend = {
  text: string;
  images: PetImageAttachment[];
};

type SpeechResultEvent = {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
};

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function speechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function glyph(name: "send" | "image" | "mic" | "volume" | "mute" | "close" | "expand" | "stop") {
  const common = "h-3.5 w-3.5";
  if (name === "send") {
    return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 12l16-8-6 16-2-6z" /></svg>;
  }
  if (name === "image") {
    return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9" r="1.5" /><path d="M21 15l-5-5L5 20" /></svg>;
  }
  if (name === "mic") {
    return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="3" width="6" height="10" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" /></svg>;
  }
  if (name === "volume") {
    return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5L6 9H3v6h3l5 4z" /><path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12" /></svg>;
  }
  if (name === "mute") {
    return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 5L6 9H3v6h3l5 4z" /><path d="M16 9l5 6M21 9l-5 6" /></svg>;
  }
  if (name === "close") {
    return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>;
  }
  if (name === "expand") {
    return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>;
  }
  return <svg viewBox="0 0 24 24" className={common} fill="none" stroke="currentColor" strokeWidth="2"><rect x="5" y="5" width="14" height="14" rx="2" /></svg>;
}

function imageError(t: Strings, code: PetImageError["code"]): string {
  if (code === "too-many") return t.imageLimit;
  if (code === "too-large") return t.imageTooLarge;
  return t.imageUnreadable;
}

function readErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  if ("status" in error && typeof (error as { status?: unknown }).status === "number") {
    return (error as { status: number }).status;
  }
  return null;
}

export function PetInlineChat({
  open, pet, figure, guest, t, locale, voiceSignal, ttsOn, onTts, onClose,
  onStatus, onExpression, onQuota, onPet, onExpand, onOpenPanel,
}: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const isZh = locale.toLowerCase().startsWith("zh");
  const [text, setText] = useState("");
  const [images, setImages] = useState<PetImageAttachment[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"guest" | "quota" | null>(null);
  const [modelAsk, setModelAsk] = useState<PetAsk | null>(null);
  const [modelConfirm, setModelConfirm] = useState<PetConfirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [queueLen, setQueueLen] = useState(0);
  const [progress, setProgress] = useState(0);
  const [tools, setTools] = useState<string[]>([]);
  const [saidUser, setSaidUser] = useState("");
  const [shown, setShown] = useState("");
  const [voiceOn, setVoiceOn] = useState(false);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [loadingConversation, setLoadingConversation] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const conversationRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const queueRef = useRef<QueuedSend[]>([]);
  const targetRef = useRef("");
  const shownRef = useRef("");
  const drainRef = useRef<(() => void) | null>(null);
  const ttsRef = useRef<PetTts | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceFinalRef = useRef("");
  const voiceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendingRef = useRef(false);

  const quick = isZh
    ? ["今天有什么公告？", "最近有什么活动？", "网站怎么加入？"]
    : ["Any notices today?", "What events are coming?", "How do I join?"];
  const showQuick = !confirm && !modelAsk && !modelConfirm && !busy && (!saidUser || shown === t.guestBody);

  useEffect(() => { conversationRef.current = conversationId; }, [conversationId]);

  useEffect(() => {
    const engine = createPetTts(false);
    ttsRef.current = engine;
    return () => {
      engine.dispose();
      if (voiceTimerRef.current) clearTimeout(voiceTimerRef.current);
      recognitionRef.current?.abort();
      recognitionRef.current = null;
      abortRef.current?.abort();
    };
  }, []);

  // 朗读偏好由 PetCard 统一持有，内联卡与设置面板共用同一个开关。
  useEffect(() => {
    ttsRef.current?.setEnabled(ttsOn);
    if (!ttsOn) ttsRef.current?.stop();
  }, [ttsOn]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      abortRef.current = null;
      ttsRef.current?.stop();
      recognitionRef.current?.abort();
      recognitionRef.current = null;
      setVoiceOn(false);
      setModelAsk(null);
      setModelConfirm(null);
      queueRef.current = [];
      setQueueLen(0);
      return;
    }
    setError("");
    if (guest) {
      setConfirm((value) => value ?? "guest");
      return;
    }
    if (conversationRef.current) return;
    let alive = true;
    setLoadingConversation(true);
    fetchConversations(pet.id)
      .then((list) => {
        if (!alive) return;
        const latest = list[0];
        if (latest && !conversationRef.current) setConversationId(latest.id);
      })
      .catch(() => undefined)
      .finally(() => { if (alive) setLoadingConversation(false); });
    return () => { alive = false; };
  }, [open, guest, pet.id]);

  // 逐字念白：每 32ms 吐 1 个字符；长回复自适应加速一点。
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      const target = targetRef.current;
      const current = shownRef.current;
      if (current.length >= target.length) {
        drainRef.current?.();
        drainRef.current = null;
        return;
      }
      const gap = target.length - current.length;
      const step = gap > 220 ? 3 : gap > 80 ? 2 : 1;
      const next = target.slice(0, current.length + step);
      shownRef.current = next;
      setShown(next);
      setProgress(Math.min(0.96, 0.18 + next.length / Math.max(1, target.length) * 0.78));
    }, 32);
    return () => window.clearInterval(timer);
  }, [open]);

  const setTyping = useCallback((value: string) => {
    targetRef.current = value;
    shownRef.current = "";
    setShown("");
    setProgress(0.18);
  }, []);

  const appendTyping = useCallback((value: string) => {
    targetRef.current += value;
  }, []);

  const drain = useCallback(() => new Promise<void>((resolve) => {
    if (shownRef.current.length >= targetRef.current.length) {
      resolve();
      return;
    }
    drainRef.current = resolve;
  }), []);

  const ensureConversation = useCallback(async (): Promise<number | null> => {
    if (guest) return null;
    if (conversationRef.current) return conversationRef.current;
    try {
      const list = await fetchConversations(pet.id);
      if (list[0]) {
        conversationRef.current = list[0].id;
        setConversationId(list[0].id);
        return list[0].id;
      }
      const created: PetConversation = await newConversation(pet.id);
      conversationRef.current = created.id;
      setConversationId(created.id);
      return created.id;
    } catch {
      return null;
    }
  }, [guest, pet.id]);

  function guestReply(raw: string): string {
    if (/公告|通知|announcement/i.test(raw)) {
      return isZh ? "最新公告都在「公告」页：/announcements。我先帮你记下入口啦。" : "Notices live under /announcements. I'll keep that link for you.";
    }
    if (/活动|报名|比赛|讲座|activity/i.test(raw)) {
      return isZh ? "活动在「活动」页：/events，报名也在那里。" : "Events are under /events, registration included.";
    }
    if (/加入|招新|入会|join/i.test(raw)) {
      return isZh ? "想加入的话去 /join，填表就行。不过先登录，我才能记住你。" : "Head to /join and fill the form. Sign in first if you want me to remember you.";
    }
    if (/登录|注册|账号|login|sign/i.test(raw)) {
      return isZh ? "登录入口在 /auth/login。登录后我就能陪你聊更多。" : "Sign in at /auth/login. Then I can chat properly.";
    }
    if (/在哪|页面|入口|导航|where|page/i.test(raw)) {
      return isZh ? "首页、公告、活动、博客、通讯录都能从顶部导航进；你说个名字，我帮你找。" : "Home, notices, events, blog, and members are in the top nav. Name one and I'll point you.";
    }
    return t.guestBody;
  }

  const finishTyping = useCallback(() => {
    setBusy(false);
    busyRef.current = false;
    setProgress(1);
    onStatus(null);
    onExpression("idle", 0);
  }, [onExpression, onStatus]);

  const speak = useCallback((reply: string) => {
    if (!reply.trim() || !ttsRef.current?.isEnabled()) return;
    ttsRef.current.speak(reply, { lang: isZh ? "zh-CN" : "en-US" });
  }, [isZh]);

  const runSend = useCallback(async (item: QueuedSend) => {
    if (!open || sendingRef.current) return;
    sendingRef.current = true;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setConfirm(null);
    setModelAsk(null);
    setModelConfirm(null);
    setTools([]);
    setSaidUser(item.text || t.imageOnly);
    setTyping("");
    onStatus({ kind: "think", text: t.statusThinking });
    onExpression("thinking", 80_000);

    let full = "";
    try {
      if (guest) {
        const reply = guestReply(item.text);
        setTyping(reply);
        await drain();
        speak(reply);
        return;
      }
      const cid = await ensureConversation();
      if (!cid) {
        setError(t.error);
        return;
      }
      const payloadImages: PetImageInput[] = item.images.map((image) => ({
        name: image.name,
        mime: image.mime as PetImageInput["mime"],
        base64: image.base64,
        width: image.width,
        height: image.height,
      }));
      const controller = new AbortController();
      abortRef.current = controller;
      const pageTitle = typeof document !== "undefined" ? document.title : undefined;
      await streamPetChat(
        {
          pet_id: pet.id,
          conversation_id: cid,
          content: item.text,
          images: payloadImages.length ? payloadImages : undefined,
          pathname: pathname ?? undefined,
          page_title: pageTitle,
          figure,
        },
        {
          onDelta: (delta) => {
            full += delta;
            appendTyping(delta);
          },
          onMeta: (data) => {
            const list = data.tools;
            if (Array.isArray(list)) setTools(list.filter((value): value is string => typeof value === "string"));
            const ask = data.ask;
            if (ask && typeof ask === "object" && (ask as PetAsk).type === "ask") {
              const options = Array.isArray((ask as PetAsk).options) ? (ask as PetAsk).options.filter((v) => typeof v === "string") : [];
              if (options.length) setModelAsk({ type: "ask", question: String((ask as PetAsk).question || ""), options });
            }
            const confirmation = data.confirm;
            if (confirmation && typeof confirmation === "object" && (confirmation as PetConfirm).type === "confirm") {
              const path = String((confirmation as PetConfirm).path || "");
              if (petAllowedOnPath(path)) {
                setModelConfirm({
                  type: "confirm",
                  question: String((confirmation as PetConfirm).question || ""),
                  label: String((confirmation as PetConfirm).label || "打开"),
                  path,
                });
              }
            }
          },
          onDone: (data) => {
            if (typeof data.conversation_id === "number") {
              conversationRef.current = data.conversation_id;
              setConversationId(data.conversation_id);
            }
            if (typeof data.pet === "object" && data.pet) onPet(data.pet as Pet);
            if (typeof data.quota === "object" && data.quota) onQuota(data.quota as Quota);
            if (typeof data.mock === "boolean" && data.mock) setTools((prev) => prev.filter((tool) => tool !== "image"));
          },
        },
        controller.signal,
      );
      if (!full.trim()) {
        const fallback = t.error;
        full = fallback;
        setTyping(fallback);
      }
      await drain();
      speak(full);
    } catch (err) {
      const status = readErrorStatus(err);
      if (status === 429) {
        setConfirm("quota");
        setTyping("");
        setSaidUser("");
        onStatus(null);
        return;
      }
      if ((err as { name?: string })?.name === "AbortError") return;
      try {
        const cid = await ensureConversation();
        if (!cid) throw err;
        const res = await chatFallback({
          pet_id: pet.id,
          conversation_id: cid,
          content: item.text,
          images: item.images.map((image) => ({
            name: image.name,
            mime: image.mime as PetImageInput["mime"],
            base64: image.base64,
            width: image.width,
            height: image.height,
          })),
          pathname: pathname ?? undefined,
          page_title: typeof document !== "undefined" ? document.title : undefined,
          figure,
        });
        full = res.reply;
        setTools(res.tools ?? []);
        setTyping(full);
        onQuota(res.quota);
        onPet(res.pet);
        await drain();
        speak(full);
      } catch (fallbackError) {
        if (readErrorStatus(fallbackError) === 429) {
          setConfirm("quota");
          setTyping("");
          setSaidUser("");
          return;
        }
        setError(t.error);
        setTyping(t.error);
        await drain();
      }
    } finally {
      finishTyping();
      sendingRef.current = false;
      abortRef.current = null;
      const next = queueRef.current.shift();
      setQueueLen(queueRef.current.length);
      if (next) void runSend(next);
    }
  }, [appendTyping, drain, ensureConversation, finishTyping, figure, guest, isZh, onExpression, onPet, onQuota, onStatus, open, pathname, pet.id, setTyping, speak, t.error, t.imageOnly, t.statusThinking]);

  const submit = useCallback((override?: string) => {
    const body = (override ?? text).trim();
    if (!body && !images.length) return;
    if (guest && !confirm) {
      // 游客也可以先聊；真正登录确认在打开时已经弹过。
    }
    const item: QueuedSend = { text: body, images };
    setText("");
    setImages([]);
    setNotice("");
    setError("");
    if (busyRef.current) {
      queueRef.current.push(item);
      setQueueLen(queueRef.current.length);
      return;
    }
    void runSend(item);
  }, [guest, confirm, images, runSend, text]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const picked = Array.from(files).filter((file) => (IMAGE_MIMES as readonly string[]).includes(file.type));
    if (!picked.length) {
      setNotice(t.imageUnreadable);
      return;
    }
    const room = BOX_IMAGES - images.length;
    if (room <= 0) {
      setNotice(t.imageLimit);
      return;
    }
    const accepted: PetImageAttachment[] = [];
    for (const file of picked.slice(0, room)) {
      try {
        accepted.push(await fitImage(file));
      } catch (err) {
        setNotice(err instanceof PetImageError ? imageError(t, err.code) : t.imageUnreadable);
      }
    }
    if (accepted.length) {
      setImages((prev) => [...prev, ...accepted].slice(0, BOX_IMAGES));
      setNotice("");
    }
    if (picked.length > room) setNotice(t.imageLimit);
  }, [images.length, t]);

  const removeImage = (index: number) => setImages((prev) => prev.filter((_, i) => i !== index));

  const startVoice = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      recognitionRef.current = null;
      setVoiceOn(false);
      onStatus(null);
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) {
      setNotice(t.error);
      return;
    }
    const recognition = new Ctor();
    recognition.lang = isZh ? "zh-CN" : "en-US";
    recognition.continuous = false;
    recognition.interimResults = true;
    voiceFinalRef.current = "";
    recognition.onresult = (event) => {
      let interim = "";
      let final = voiceFinalRef.current;
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const phrase = result[0]?.transcript ?? "";
        if (result.isFinal) final += phrase;
        else interim += phrase;
      }
      voiceFinalRef.current = final;
      setText(`${final}${interim}`.trimStart());
      onStatus({ kind: "listen", text: t.statusListening });
      if (final.trim()) {
        if (voiceTimerRef.current) clearTimeout(voiceTimerRef.current);
        voiceTimerRef.current = setTimeout(() => {
          const said = final.trim();
          recognition.stop();
          if (said) submit(said);
        }, 350);
      }
    };
    recognition.onerror = (event) => {
      recognitionRef.current = null;
      setVoiceOn(false);
      onStatus(null);
      if (event.error !== "aborted" && event.error !== "no-speech") setNotice(t.error);
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      setVoiceOn(false);
      onStatus(null);
    };
    recognitionRef.current = recognition;
    setVoiceOn(true);
    setConfirm(null);
    try {
      recognition.start();
      onStatus({ kind: "listen", text: t.statusListening });
      onExpression("listening", 9000);
    } catch {
      recognitionRef.current = null;
      setVoiceOn(false);
      setNotice(t.error);
    }
  }, [isZh, onExpression, onStatus, submit, t.error, t.statusListening]);

  useEffect(() => {
    if (!open || voiceSignal <= 0) return;
    const timer = setTimeout(startVoice, 60);
    return () => clearTimeout(timer);
    // 只在新增语音信号时启动，不跟随 startVoice 的函数身份。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceSignal, open]);

  // 编号快捷问法：输入框没焦点时按 1/2/3 直接发送。
  useEffect(() => {
    if (!open || confirm || busy || text) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("textarea, input, [contenteditable=true]")) return;
      const index = Number(event.key);
      if (index >= 1 && index <= quick.length) {
        event.preventDefault();
        submit(quick[index - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, confirm, open, quick, submit, text]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  const toggleTts = () => {
    const next = !ttsOn;
    onTts(next);
    if (!next) ttsRef.current?.stop();
  };

  const confirmCard = confirm ? (
    <div data-pet-ui="inline-confirm" className="rounded-xl border border-sky-200/80 bg-sky-50/80 p-2.5 text-[11px] leading-5 text-slate-600 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-slate-300">
      <p className="font-medium text-slate-700 dark:text-slate-200">
        {confirm === "guest" ? t.guestAsk : t.quotaOut}
      </p>
      {confirm === "quota" ? <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{t.quotaOutHint}</p> : null}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {confirm === "guest" ? (
          <>
            <button type="button" onClick={() => router.push(`/${locale}/auth/login`)}
              className="rounded-lg bg-sky-500 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-sky-600">
              {t.guestGo}
            </button>
            <button type="button" onClick={() => { setConfirm(null); setSaidUser(""); setTyping(t.guestBody); }}
              className="rounded-lg border border-slate-300/80 bg-white/70 px-2.5 py-1 text-[10px] text-slate-600 hover:bg-white dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              {t.guestLater}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => { onClose(); onOpenPanel("quota"); }}
              className="rounded-lg bg-sky-500 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-sky-600">
              {t.goQuota}
            </button>
            <button type="button" onClick={() => setConfirm(null)}
              className="rounded-lg border border-slate-300/80 bg-white/70 px-2.5 py-1 text-[10px] text-slate-600 hover:bg-white dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              {t.close}
            </button>
          </>
        )}
      </div>
    </div>
  ) : null;

  const modelCard = modelAsk ? (
    <div data-pet-ui="inline-ask" className="mb-1.5 rounded-xl border border-sky-200/80 bg-sky-50/80 p-2 text-[11px] leading-5 text-slate-600 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-slate-300">
      <p className="font-medium text-slate-700 dark:text-slate-200">{modelAsk.question}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {modelAsk.options.map((option) => (
          <button key={option} type="button" onClick={() => { setModelAsk(null); submit(option); }}
            className="rounded-lg border border-sky-300/80 bg-white/80 px-2 py-1 text-[10px] text-sky-700 hover:bg-sky-100 dark:border-sky-400/30 dark:bg-slate-800/70 dark:text-sky-200">
            {option}
          </button>
        ))}
      </div>
    </div>
  ) : modelConfirm ? (
    <div data-pet-ui="inline-page-confirm" className="mb-1.5 rounded-xl border border-sky-200/80 bg-sky-50/80 p-2 text-[11px] leading-5 text-slate-600 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-slate-300">
      <p className="font-medium text-slate-700 dark:text-slate-200">{modelConfirm.question}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <button type="button" onClick={() => {
          const path = modelConfirm.path;
          setModelConfirm(null);
          router.push(path.startsWith(`/${locale}`) ? path : `/${locale}${path}`);
        }}
          className="rounded-lg bg-sky-500 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-sky-600">
          {modelConfirm.label}
        </button>
        <button type="button" onClick={() => { setModelConfirm(null); setSaidUser(""); setTyping(isZh ? "好，先不打开。" : "Okay, not now."); }}
          className="rounded-lg border border-slate-300/80 bg-white/70 px-2.5 py-1 text-[10px] text-slate-600 hover:bg-white dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
          {isZh ? "先不打开" : "Not now"}
        </button>
      </div>
    </div>
  ) : null;

  const busyBar = busy ? (
    <div className="flex items-center gap-1.5 text-[10px] text-sky-600 dark:text-sky-300">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
      <span className="truncate">{statusLabel(busy, shown, t)}</span>
      {progress > 0 ? (
        <span className="relative ml-auto h-1.5 w-14 overflow-hidden rounded-full bg-sky-100 dark:bg-sky-900/40">
          <span className="absolute inset-y-0 left-0 rounded-full bg-sky-400 transition-[width] duration-300" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      ) : null}
    </div>
  ) : null;

  if (!open) return null;

  return (
    <div
      data-pet-ui="inline-chat"
      onPointerDown={(event) => event.stopPropagation()}
      onDrop={(event) => { event.preventDefault(); void addFiles(event.dataTransfer.files); }}
      onDragOver={(event) => event.preventDefault()}
      className="pointer-events-auto w-full rounded-[20px] border-2 border-sky-400/80 bg-gradient-to-b from-white/98 via-white/96 to-sky-50/95 p-2 text-slate-700 shadow-[0_1px_3px_rgba(14,116,144,0.12),0_10px_30px_-8px_rgba(14,116,144,0.35)] backdrop-blur-xl dark:border-sky-400/40 dark:from-slate-900/98 dark:via-slate-900/96 dark:to-slate-950/95 dark:text-slate-200"
    >
      <div className="mb-1 flex items-center gap-1.5">
        <span className="truncate text-[10px] font-semibold text-sky-700 dark:text-sky-300">{petName(pet, figure)}</span>
        {queueLen ? (
          <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-medium text-amber-700 dark:bg-amber-400/15 dark:text-amber-200">
            {t.queued} {queueLen}
          </span>
        ) : null}
        <span className="flex-1" />
        <button type="button" title={t.tts} aria-label={t.tts} onClick={toggleTts}
          className={`flex h-6 w-6 items-center justify-center rounded-full transition ${ttsOn ? "bg-sky-500 text-white" : "text-slate-400 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-sky-400/10"}`}>
          {glyph(ttsOn ? "volume" : "mute")}
        </button>
        <button type="button" title={t.expandChat} aria-label={t.expandChat} onClick={onExpand}
          className="flex h-6 w-6 items-center justify-center rounded-full text-slate-400 transition hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-sky-400/10">
          {glyph("expand")}
        </button>
        <button type="button" title={t.close} aria-label={t.close} onClick={onClose}
          className="flex h-6 w-6 items-center justify-center rounded-full border border-slate-300/70 bg-white/80 text-slate-500 transition hover:border-sky-400 hover:text-sky-600 dark:border-slate-600 dark:bg-slate-800/80 dark:text-slate-300">
          {glyph("close")}
        </button>
      </div>

      {saidUser ? (
        <div className="mb-1.5 flex justify-end">
          <button type="button" title={t.close} onClick={() => setSaidUser("")}
            className="max-w-[88%] rounded-xl border border-dashed border-amber-300/90 bg-amber-50/95 px-2 py-1 text-left text-[10px] leading-4 text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100">
            <span className="mb-0.5 block text-[8px] text-amber-600/80 dark:text-amber-300/80">{t.you}</span>
            <span className="line-clamp-3 whitespace-pre-wrap">{saidUser}</span>
          </button>
        </div>
      ) : null}

      {confirmCard}
      {modelCard}

      {!confirm && !modelAsk && !modelConfirm && (shown || busy) ? (
        <div data-pet-ui="inline-reply" className="mb-1.5">
          {tools.length ? (
            <div className="mb-1 flex flex-wrap gap-1">
              {tools.includes("site") ? <span className="rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[9px] text-sky-700 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200">{t.toolSite}</span> : null}
              {tools.includes("image") ? <span className="rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[9px] text-sky-700 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200">{t.toolImage}</span> : null}
            </div>
          ) : null}
          <button type="button" onClick={() => { targetRef.current = shown; shownRef.current = shown; }} className="block w-full text-left">
            <p className="max-h-[34vh] overflow-y-auto whitespace-pre-wrap break-words text-[12px] leading-5 text-slate-700 dark:text-slate-200">
              {shown}
              {busy ? <span className="ml-0.5 inline-block h-3 w-1 translate-y-0.5 animate-pulse bg-sky-400" /> : null}
            </p>
          </button>
          {error ? <p className="mt-1 text-[10px] text-rose-500">{error}</p> : null}
        </div>
      ) : null}

      {busyBar}

      {showQuick ? (
        <div className="mb-1.5 space-y-1">
          <p className="px-0.5 text-[9px] font-medium uppercase tracking-wide text-slate-400">{t.quickAsk}</p>
          {quick.map((item, index) => (
            <button key={item} type="button" onClick={() => submit(item)}
              className="flex w-full items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white/80 px-1.5 py-1 text-left text-[10px] text-slate-600 transition hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
              <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-sky-400 text-[8px] font-semibold text-sky-600">{index + 1}</span>
              <span className="truncate">{item}</span>
            </button>
          ))}
        </div>
      ) : null}

      {images.length ? (
        <div className="mb-1.5 flex flex-wrap gap-1">
          {images.map((image, index) => (
            <div key={`${image.name}-${index}`} className="relative h-11 w-11 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`data:${image.mime};base64,${image.base64}`} alt={image.name} className="h-full w-full object-cover" />
              <button type="button" aria-label={t.close} onClick={() => removeImage(index)}
                className="absolute right-0.5 top-0.5 grid h-4 w-4 place-items-center rounded-full bg-black/60 text-[10px] leading-none text-white">×</button>
            </div>
          ))}
        </div>
      ) : null}

      {notice ? <p className="mb-1 px-0.5 text-[9px] text-amber-600 dark:text-amber-300">{notice}</p> : null}

      {!confirm ? (
      <div className="flex items-end gap-1 rounded-xl border border-dashed border-slate-300/90 bg-white/70 px-1.5 py-1 focus-within:border-solid focus-within:border-sky-400 dark:border-slate-600 dark:bg-slate-800/70">
        <textarea
          ref={inputRef}
          data-pet-ui="inline-input"
          rows={1}
          value={text}
          placeholder={voiceOn ? t.listening : loadingConversation ? t.sending : t.placeholder}
          onChange={(event) => setText(event.target.value.slice(0, 500))}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          onPaste={(event) => {
            const files = event.clipboardData?.files;
            if (files?.length) {
              event.preventDefault();
              void addFiles(files);
            }
          }}
          className="max-h-24 min-h-[28px] flex-1 resize-none bg-transparent px-1 py-1 text-[12px] leading-5 text-slate-700 outline-none placeholder:text-slate-400 dark:text-slate-200"
        />
        <input ref={fileRef} type="file" accept={IMAGE_MIMES.join(",")} multiple hidden
          onChange={(event) => { if (event.target.files) void addFiles(event.target.files); event.target.value = ""; }} />
        <button type="button" title={t.attach} aria-label={t.attach} onClick={() => fileRef.current?.click()}
          className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-sky-400/10">
          {glyph("image")}
        </button>
        <button type="button" title={voiceOn ? t.stop : t.voice} aria-label={voiceOn ? t.stop : t.voice} onClick={startVoice}
          className={`mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition ${voiceOn ? "bg-rose-500 text-white" : "text-slate-400 hover:bg-sky-50 hover:text-sky-600 dark:hover:bg-sky-400/10"}`}>
          {glyph(voiceOn ? "stop" : "mic")}
        </button>
        <button type="button" title={t.send} aria-label={t.send} onClick={() => submit()}
          disabled={(!text.trim() && !images.length) || loadingConversation}
          className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-sky-500 text-white transition hover:bg-sky-600 disabled:cursor-default disabled:opacity-40">
          {glyph("send")}
        </button>
      </div>
      ) : null}
      {queueLen ? <p className="mt-1 px-0.5 text-[9px] text-amber-600 dark:text-amber-300">{t.queueHint}</p> : null}
    </div>
  );
}

function statusLabel(busy: boolean, shown: string, t: Strings): string {
  if (!busy) return "";
  if (!shown) return t.thinking;
  return t.writing;
}

function petName(pet: Pet, figure: "big-fish" | "claude"): string {
  if (pet.display_name) return pet.display_name;
  return figure === "claude" ? (pet.character_key === "big-fish" ? "Claude 娘" : pet.character_key) : "大肥鱼";
}
