"use client";

/**
 * 桌宠面板：聊天 / 设置 / 小本子 / 友谊 / 额度。
 *
 * 所有面板都限制在 280×340 的卡片内部，避免把「网页内小插件」做成大抽屉。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/i18n/provider";
import type {
  Notebook,
  Pet,
  PetAsk,
  PetBootstrap,
  PetCharacter,
  PetConfirm,
  PetConversation,
  PetMemory,
  PetMessage,
  PetImageInput,
  Quota,
} from "@/lib/api/pet";
import {
  chatFallback,
  addMemory,
  deleteMemory,
  fetchConversations,
  fetchMemories,
  fetchMessages,
  fetchNotebook,
  hideConversation,
  newConversation,
  patPet,
  streamPetChat,
  updateMemory,
} from "@/lib/api/pet";
import { angerLabel, petAvatar } from "@/lib/pet/assets";
import { petAllowedOnPath, petHref, petUserSettingsPath } from "@/lib/pet/access";
import { COOPANION_FIGURE_OPTIONS, COOPANION_OUTFITS, COOPANION_SCHEME_OPTIONS, type CoopanionFigure, type CoopanionOutfit, type CoopanionScheme } from "@/lib/pet/outfits";
import { actionLabel, MAX_HOVER_ACTIONS, PET_HOVER_ACTIONS, type PetHoverAction, type PetRoamMode } from "@/lib/pet/interactions";
import { readPetPrefs } from "@/lib/pet/prefs";
import { CHAT_IMAGES, IMAGE_MIMES, PetImageError, fitImage, type PetImageAttachment } from "@/lib/pet/images";
import { petStrings } from "@/lib/pet/strings";

type PetStatus = { kind: "think" | "listen" | "work"; text: string } | null;

type BasePanelProps = {
  pet: Pet;
  character: PetCharacter;
  t: ReturnType<typeof petStrings>;
  bootstrap: PetBootstrap;
  guest?: boolean;
  figure?: CoopanionFigure;
  figureOptions?: CoopanionFigure[];
  figureTagline?: string;
  onFigure?: (figure: CoopanionFigure) => void;
  outfit?: CoopanionOutfit;
  outfitOptions?: CoopanionOutfit[];
  onOutfit?: (outfit: CoopanionOutfit) => void;
  scheme?: CoopanionScheme;
  schemeOptions?: CoopanionScheme[];
  onScheme?: (scheme: CoopanionScheme) => void;
  hoverActions?: PetHoverAction[];
  onHoverActions?: (actions: PetHoverAction[]) => void;
  soundOn?: boolean;
  onSound?: (on: boolean) => void;
  ttsOn?: boolean;
  onTts?: (on: boolean) => void;
  doubleClickChat?: boolean;
  onDoubleClickChat?: (on: boolean) => void;
  roamMode?: PetRoamMode;
  roamLabel?: string;
  onRoam?: () => void;
  userScale?: number;
  onUserScale?: (scale: number) => void;
  fade?: number;
  onFade?: (fade: number) => void;
  voiceSignal?: number;
  onStatus?: (status: PetStatus) => void;
  onUserBubble?: (text: string) => void;
  onPatch: (patch: Partial<Pet>) => Promise<void> | void;
  onPatchAll: (patch: Partial<Pet>) => Promise<void>;
  onAdd: (characterKey: string) => Promise<void>;
  onBubble: (text: string) => void;
  onExpression: (expression: string, ms?: number) => void;
  onQuota: (quota: Quota) => void;
  onPet: (pet: Pet) => void;
  onOpenPanel: (tab: "chat" | "settings" | "notebook" | "friends" | "quota") => void;
};

type SpeechAlternative = { transcript: string };
type SpeechResult = { 0: SpeechAlternative; isFinal: boolean; length: number };
type SpeechEvent = { resultIndex: number; results: ArrayLike<SpeechResult> };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionCtor = new () => Recognition;

/* ---------- 聊天 ---------- */
export function PetChatPanel({
  pet,
  character,
  t,
  bootstrap,
  figure = "big-fish",
  voiceSignal = 0,
  onStatus,
  onUserBubble,
  onBubble,
  onExpression,
  onQuota,
  onPet,
}: BasePanelProps) {
  const router = useRouter();
  const { locale } = useI18n();
  const guest = bootstrap.guest;
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [conversations, setConversations] = useState<PetConversation[]>([]);
  const [messages, setMessages] = useState<PetMessage[]>([]);
  const [input, setInput] = useState("");
  const [images, setImages] = useState<PetImageAttachment[]>([]);
  const [imageNotice, setImageNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [forceAvailable, setForceAvailable] = useState(false);
  const [modelAsk, setModelAsk] = useState<PetAsk | null>(null);
  const [modelConfirm, setModelConfirm] = useState<PetConfirm | null>(null);
  const [adoptPrompt, setAdoptPrompt] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listening, setListening] = useState(false);
  const [voiceHint, setVoiceHint] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  useEffect(() => () => recognitionRef.current?.abort(), []);
  useEffect(() => () => onStatus?.(null), [onStatus]);

  function toggleVoice() {
    if (guest) {
      setVoiceHint(t.guestBody);
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      onStatus?.(null);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: RecognitionCtor;
      webkitSpeechRecognition?: RecognitionCtor;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setVoiceHint(locale.toLowerCase().startsWith("zh") ? "这个浏览器不支持语音输入，先打字吧。" : "This browser doesn't support voice input.");
      window.setTimeout(() => setVoiceHint(""), 4200);
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = locale.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (event) => {
        let text = "";
        for (let i = 0; i < event.results.length; i += 1) {
          text += event.results[i]?.[0]?.transcript ?? "";
        }
        setInput(text.trim());
      };
      rec.onerror = (event) => {
        setListening(false);
        onStatus?.(null);
        const denied = event.error === "not-allowed" || event.error === "service-not-allowed";
        setVoiceHint(
          denied
            ? (locale.toLowerCase().startsWith("zh") ? "麦克风权限被拒绝了，在浏览器设置里允许后再试。" : "Microphone permission was denied.")
            : (locale.toLowerCase().startsWith("zh") ? "没听清，再说一次？" : "Didn't catch that. Try again?"),
        );
        window.setTimeout(() => setVoiceHint(""), 4200);
      };
      rec.onend = () => {
        setListening(false);
        onStatus?.(null);
      };
      recognitionRef.current = rec;
      setVoiceHint("");
      setListening(true);
      onStatus?.({ kind: "listen", text: t.statusListening });
      rec.start();
    } catch {
      setListening(false);
      onStatus?.(null);
      setVoiceHint(locale.toLowerCase().startsWith("zh") ? "语音输入打不开，先打字吧。" : "Voice input failed to start.");
    }
  }

  // Coopanion 的语音按钮是悬浮入口；点它时打开聊天面板并自动开始收音。
  const lastVoiceSignal = useRef(voiceSignal);
  useEffect(() => {
    if (voiceSignal === lastVoiceSignal.current) return;
    lastVoiceSignal.current = voiceSignal;
    if (voiceSignal > 0 && !busy) toggleVoice();
    // toggleVoice 依赖当前 listening/guest 状态；只在信号变化时触发一次即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceSignal]);

  const tempId = useRef(-1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMessages([]);
    setConversationId(null);
    setError("");
    setModelAsk(null);
    setModelConfirm(null);
    if (guest) {
      setLoading(false);
      return () => { cancelled = true; };
    }
    fetchConversations(pet.id)
      .then(async (rows) => {
        if (cancelled) return;
        setConversations(rows);
        if (rows.length) {
          setConversationId(rows[0].id);
          const msgs = await fetchMessages(rows[0].id);
          if (!cancelled) setMessages(msgs);
        } else {
          const conv = await newConversation(pet.id);
          if (!cancelled) {
            setConversationId(conv.id);
            setConversations([conv]);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setError(t.error);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [guest, pet.id, t.error]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function addImages(files: FileList | File[]) {
    setImageNotice("");
    const room = CHAT_IMAGES - images.length;
    const picked = Array.from(files).filter((file) => IMAGE_MIMES.includes(file.type as typeof IMAGE_MIMES[number]));
    if (!picked.length) return;
    if (room <= 0) {
      setImageNotice(`最多 ${CHAT_IMAGES} 张图片`);
      return;
    }
    if (picked.length > room) setImageNotice(`最多 ${CHAT_IMAGES} 张图片，多出的没有加进来`);
    const prepared: PetImageAttachment[] = [];
    for (const file of picked.slice(0, room)) {
      try {
        prepared.push(await fitImage(file));
      } catch (err) {
        const code = err instanceof PetImageError ? err.code : "unreadable";
        setImageNotice(
          code === "too-large"
            ? (locale.startsWith("zh") ? "这张图太大了" : "That image is too large")
            : (locale.startsWith("zh") ? "读不了这张图" : "Can't read that image"),
        );
      }
    }
    if (prepared.length) setImages((prev) => [...prev, ...prepared].slice(0, CHAT_IMAGES));
  }

  function guestReply(text: string): string {
    const raw = text.trim();
    if (/公告|通知|announcement/i.test(raw)) {
      return locale.startsWith("zh") ? "最新公告都在「公告」页：/announcements。我先帮你记下入口啦。" : "Notices live under /announcements. I'll keep that link for you.";
    }
    if (/活动|报名|比赛|讲座|activity/i.test(raw)) {
      return locale.startsWith("zh") ? "活动在「活动」页：/events，报名也在那里。" : "Events are under /events, registration included.";
    }
    if (/加入|招新|入会|join/i.test(raw)) {
      return locale.startsWith("zh") ? "想加入的话去 /join，填表就行。不过先登录，我才能记住你。" : "Head to /join and fill the form. Sign in first if you want me to remember you.";
    }
    if (/登录|注册|账号|login|sign/i.test(raw)) {
      return locale.startsWith("zh") ? "登录入口在 /auth/login。登录后我就能陪你聊更多。" : "Sign in at /auth/login. Then I can chat properly.";
    }
    if (/在哪|页面|入口|导航|where|page/i.test(raw)) {
      return locale.startsWith("zh") ? "首页、公告、活动、博客、通讯录都能从顶部导航进；你说个名字，我帮你找。" : "Home, notices, events, blog, and members are in the top nav. Name one and I'll point you.";
    }
    setAdoptPrompt(true);
    return t.guestBody;
  }

  function applyModelUi(ask: PetAsk | null | undefined, confirmation: PetConfirm | null | undefined) {
    if (ask?.type === "ask" && Array.isArray(ask.options)) {
      const options = ask.options.filter((value) => typeof value === "string");
      if (options.length) {
        setModelAsk({ type: "ask", question: String(ask.question || ""), options });
      }
    }
    if (confirmation?.type === "confirm") {
      const path = String(confirmation.path || "");
      if (petAllowedOnPath(path)) {
        setModelConfirm({
          type: "confirm",
          question: String(confirmation.question || ""),
          label: String(confirmation.label || (locale.startsWith("zh") ? "打开" : "Open")),
          path,
        });
      }
    }
  }

  async function send(force = false, override?: string) {
    const text = (override ?? input).trim();
    const sendingImages = images;
    if ((!text && !sendingImages.length) || busy) return;
    setInput("");
    setImages([]);
    setImageNotice("");
    setError("");
    setAdoptPrompt(false);
    setModelAsk(null);
    setModelConfirm(null);
    const displayText = text || t.imageOnly;
    onUserBubble?.(displayText);
    if (guest) {
      const reply = guestReply(text);
      setMessages((prev) => [
        ...prev,
        { id: tempId.current--, role: "user", content: displayText, token_count: 0, safety: "ok", deleted_by_user: false },
        { id: tempId.current--, role: "assistant", content: reply, token_count: 0, safety: "guest", deleted_by_user: false },
      ]);
      onBubble?.(reply);
      return;
    }
    if (!conversationId) return;
    setBusy(true);
    onExpression("thinking", 80_000);
    onStatus?.({ kind: "think", text: t.statusThinking });
    let fullReply = "";
    const userMsg: PetMessage = {
      id: tempId.current--, role: "user", content: displayText, token_count: 0,
      safety: "ok", deleted_by_user: false,
      local_images: sendingImages.map((image) => ({ name: image.name, mime: image.mime, base64: image.base64 })),
    };
    const assistantId = tempId.current--;
    const assistantMsg: PetMessage = {
      id: assistantId, role: "assistant", content: "", token_count: 0,
      safety: "ok", deleted_by_user: false,
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    const controller = new AbortController();
    abortRef.current = controller;
    const payloadImages: PetImageInput[] = sendingImages.map((image) => ({
      name: image.name,
      mime: image.mime as PetImageInput["mime"],
      base64: image.base64,
      width: image.width,
      height: image.height,
    }));
    try {
      await streamPetChat({
        pet_id: pet.id,
        conversation_id: conversationId,
        content: text,
        images: payloadImages.length ? payloadImages : undefined,
        force,
        pathname: typeof window !== "undefined" ? window.location.pathname : undefined,
        page_title: typeof document !== "undefined" ? document.title.slice(0, 200) : undefined,
        persona: readPetPrefs(bootstrap.user?.id)?.persona,
        figure,
      }, {
        onDelta: (chunk) => {
          fullReply += chunk;
          setMessages((prev) => prev.map((m) => m.id === assistantId ? { ...m, content: m.content + chunk } : m));
        },
        onMeta: (data) => {
          applyModelUi(
            data.ask && typeof data.ask === "object" ? data.ask as PetAsk : null,
            data.confirm && typeof data.confirm === "object" ? data.confirm as PetConfirm : null,
          );
        },
        onDone: (data) => {
          const nextPet = data.pet as Pet | undefined;
          const quota = data.quota as Quota | undefined;
          if (nextPet) onPet(nextPet);
          setForceAvailable(Boolean(data.force_available));
          if (quota) onQuota(quota);
          if (fullReply.trim()) onBubble?.(fullReply.trim());
          if (data.warning) {
            onExpression("pout", 2200);
          } else {
            onExpression("happy", 2200);
          }
        },
      }, controller.signal);
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : t.error;
      if (message.includes("封禁")) {
        setError(message);
      } else {
        // SSE 失败时降级一次非流式；若仍未成功，再把错误留在面板里
        try {
          const res = await chatFallback({
            pet_id: pet.id,
            conversation_id: conversationId,
            content: text,
            images: payloadImages.length ? payloadImages : undefined,
            force,
            pathname: typeof window !== "undefined" ? window.location.pathname : undefined,
            page_title: typeof document !== "undefined" ? document.title.slice(0, 200) : undefined,
            persona: readPetPrefs(bootstrap.user?.id)?.persona,
            figure,
          });
          setMessages((prev) => prev.map((m) => m.id === assistantId ? { ...m, content: res.reply } : m));
          applyModelUi(res.ask, res.confirm);
          if (res.reply.trim()) onBubble?.(res.reply.trim());
          onQuota(res.quota);
          onExpression("happy", 2200);
        } catch (fallbackErr) {
          const fallbackMessage = fallbackErr instanceof Error ? fallbackErr.message : message;
          setMessages((prev) => prev.map((m) => m.id === assistantId ? { ...m, content: t.error } : m));
          setError(fallbackMessage);
          onExpression("pout", 2200);
        }
      }
    } finally {
      setBusy(false);
      onStatus?.(null);
      abortRef.current = null;
    }
  }

  async function switchConversation(id: number) {
    if (id === conversationId) return;
    setConversationId(id);
    setMessages([]);
    setModelAsk(null);
    setModelConfirm(null);
    try {
      const msgs = await fetchMessages(id);
      setMessages(msgs);
    } catch {
      setError(t.error);
    }
  }

  async function startNew() {
    try {
      abortRef.current?.abort();
      const conv = await newConversation(pet.id);
      setConversationId(conv.id);
      setConversations((prev) => [conv, ...prev]);
      setMessages([]);
      setError("");
      setModelAsk(null);
      setModelConfirm(null);
    } catch {
      setError(t.error);
    }
  }

  async function hideActive() {
    if (!conversationId) return;
    try {
      await hideConversation(conversationId);
      const rest = conversations.filter((c) => c.id !== conversationId);
      setConversations(rest);
      setModelAsk(null);
      setModelConfirm(null);
      if (rest.length) {
        setConversationId(rest[0].id);
        setMessages(await fetchMessages(rest[0].id));
      } else {
        setConversationId(null);
        setMessages([]);
      }
    } catch {
      setError(t.error);
    }
  }

  if (guest) {
    return (
      <div className="flex h-full flex-col">
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
          {messages.length === 0 ? (
            <div className="rounded-2xl border border-sky-200/70 bg-white/70 p-3 text-[12px] leading-5 text-slate-600 dark:border-sky-400/20 dark:bg-slate-900/60 dark:text-slate-300">
              <div className="mb-1 text-[15px] font-semibold text-slate-800 dark:text-white">{t.guestTitle}</div>
              {t.guestBody}
            </div>
          ) : null}
          {messages.map((m) => (
            <div key={m.id} className={`mb-2 flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[230px] rounded-2xl px-2.5 py-1.5 text-[12px] leading-5 ${
                m.role === "user"
                  ? "bg-sky-500 text-white"
                  : "border border-slate-200/80 bg-white/80 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              }`}>
                {m.content}
              </div>
            </div>
          ))}
          {(adoptPrompt || messages.length === 0) ? (
            <div className="mt-2 space-y-1.5">
              <button
                className="w-full rounded-xl bg-sky-500 px-3 py-2 text-[12px] font-semibold text-white hover:bg-sky-600"
                onClick={() => router.push(`/${locale}/auth/login`)}
              >
                {t.guestYes}
              </button>
              <button
                className="w-full rounded-xl border border-slate-300/80 bg-white/70 px-3 py-2 text-[12px] text-slate-600 hover:bg-white dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300"
                onClick={() => {
                  setAdoptPrompt(false);
                  setMessages((prev) => [...prev, {
                    id: tempId.current--, role: "assistant", content: t.guestSite,
                    token_count: 0, safety: "guest", deleted_by_user: false,
                  }]);
                }}
              >
                {t.guestNo}
              </button>
            </div>
          ) : null}
        </div>
        <div className="border-t border-slate-200/70 p-2 dark:border-slate-700/70">
          <div className="flex gap-1.5">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
              placeholder={t.placeholder}
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white/80 px-2.5 py-2 text-[12px] outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900/70 dark:text-white"
            />
            <button
              onClick={() => void send()}
              className="rounded-xl bg-sky-500 px-3 text-[12px] font-semibold text-white hover:bg-sky-600"
            >
              {t.send}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-slate-200/60 px-2 pb-1.5 dark:border-slate-700/60">
        <select
          value={conversationId ?? 0}
          onChange={(e) => void switchConversation(Number(e.target.value))}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white/80 px-1.5 py-1 text-[11px] text-slate-600 outline-none dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-300"
        >
          {conversationId ? null : <option value={0}>{t.newChat}</option>}
          {conversations.map((c) => (
            <option key={c.id} value={c.id}>{c.title || t.newChat}</option>
          ))}
        </select>
        <button onClick={() => void startNew()} className="rounded-lg px-1.5 py-1 text-[11px] text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-400/10">{t.newChat}</button>
        <button onClick={() => void hideActive()} className="rounded-lg px-1 py-1 text-[11px] text-slate-400 hover:text-rose-500" title={t.deleteChat}>×</button>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 py-2">
        {loading ? <div className="text-center text-[11px] text-slate-400">{t.sending}</div> : null}
        {!loading && messages.length === 0 ? (
          <div className="rounded-xl bg-slate-50/70 p-2 text-[11px] leading-5 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
            {t.emptyChat}
          </div>
        ) : null}
        {messages.map((m) => {
          const mine = m.role === "user";
          const bubbleImages = m.images?.length ? m.images : m.local_images;
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              {!mine ? (
                <img src={petAvatar(character.key)} alt="" className="mr-1 mt-1 h-5 w-5 rounded-full object-cover" />
              ) : null}
              <div className={`max-w-[210px] whitespace-pre-wrap rounded-2xl px-2.5 py-1.5 text-[12px] leading-5 ${
                mine
                  ? "bg-sky-500 text-white"
                  : "border border-slate-200/80 bg-white/80 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              }`}>
                {bubbleImages?.length ? (
                  <div className={`mb-1 grid gap-1 ${bubbleImages.length > 4 ? "grid-cols-4" : "grid-cols-2"}`}>
                    {bubbleImages.map((image, index) => (
                      <img
                        key={`${image.name}-${index}`}
                        src={`data:${image.mime};base64,${image.base64}`}
                        alt={image.name}
                        className="h-14 w-full rounded-lg object-cover"
                      />
                    ))}
                  </div>
                ) : null}
                {m.content || (busy ? "…" : "")}
              </div>
            </div>
          );
        })}
      </div>
      {modelAsk ? (
        <div data-pet-ui="chat-ask" className="mx-2 mb-1 rounded-xl border border-sky-200/80 bg-sky-50/80 p-2 text-[11px] leading-5 text-slate-600 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-slate-300">
          <div className="flex flex-wrap gap-1.5">
            {modelAsk.options.map((option) => (
              <button
                key={option}
                type="button"
                disabled={busy}
                onClick={() => { setModelAsk(null); void send(false, option); }}
                className="rounded-lg border border-sky-300/80 bg-white/80 px-2 py-1 text-[10px] text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-400/30 dark:bg-slate-800/70 dark:text-sky-200"
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      ) : modelConfirm ? (
        <div data-pet-ui="chat-page-confirm" className="mx-2 mb-1 rounded-xl border border-sky-200/80 bg-sky-50/80 p-2 text-[11px] leading-5 text-slate-600 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-slate-300">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const path = modelConfirm.path;
                setModelConfirm(null);
                router.push(petHref(locale, path));
              }}
              className="rounded-lg bg-sky-500 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-sky-600 disabled:opacity-50"
            >
              {modelConfirm.label}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setModelConfirm(null);
                void send(false, locale.toLowerCase().startsWith("zh") ? "先不打开" : "Not now");
              }}
              className="rounded-lg border border-slate-300/80 bg-white/70 px-2.5 py-1 text-[10px] text-slate-600 hover:bg-white disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-300"
            >
              {locale.toLowerCase().startsWith("zh") ? "先不打开" : "Not now"}
            </button>
          </div>
        </div>
      ) : null}
      {forceAvailable && !busy ? (
        <div className="mx-2 mb-1 rounded-xl border border-amber-300/70 bg-amber-50/80 px-2 py-1.5 text-[10px] leading-4 text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
          {t.forceHint}
          <button
            onClick={() => { setInput(input || "我要继续"); void send(true); }}
            className="ml-1 rounded-md bg-amber-500 px-1.5 py-0.5 font-semibold text-white hover:bg-amber-600"
          >
            {t.force}
          </button>
        </div>
      ) : null}
      {error ? <div className="mx-2 mb-1 rounded-lg bg-rose-50 px-2 py-1 text-[10px] text-rose-600 dark:bg-rose-500/10 dark:text-rose-300">{error}</div> : null}
      {voiceHint ? <div className="mx-2 mb-1 rounded-lg bg-sky-50 px-2 py-1 text-[10px] text-sky-700 dark:bg-sky-400/10 dark:text-sky-200">{voiceHint}</div> : null}
      {imageNotice ? <div className="mx-2 mb-1 rounded-lg bg-amber-50 px-2 py-1 text-[10px] text-amber-700 dark:bg-amber-400/10 dark:text-amber-200">{imageNotice}</div> : null}
      {!guest && images.length ? (
        <div className="mx-2 mb-1 flex flex-wrap gap-1">
          {images.map((image, index) => (
            <div key={`${image.name}-${index}`} className="group relative h-10 w-10 overflow-hidden rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
              <img src={`data:${image.mime};base64,${image.base64}`} alt={image.name} className="h-full w-full object-cover" />
              <button
                type="button"
                title={locale.startsWith("zh") ? "移除" : "Remove"}
                onClick={() => setImages((prev) => prev.filter((_, i) => i !== index))}
                className="absolute right-0 top-0 flex h-4 w-4 items-center justify-center rounded-bl-md bg-slate-900/70 text-[10px] text-white opacity-0 transition group-hover:opacity-100"
              >
                ×
              </button>
            </div>
          ))}
          <span className="self-center text-[9px] text-slate-400">{images.length}/{CHAT_IMAGES}</span>
        </div>
      ) : null}
      <div className="border-t border-slate-200/70 p-2 dark:border-slate-700/70">
        <div className="flex items-end gap-1.5">
          {!guest ? (
            <>
              <input
                ref={fileRef}
                type="file"
                accept={IMAGE_MIMES.join(",")}
                multiple
                hidden
                onChange={(event) => {
                  if (event.target.files) void addImages(event.target.files);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                title={t.attach}
                aria-label={t.attach}
                className="rounded-xl bg-slate-100 px-2 py-2 text-slate-500 hover:bg-sky-50 hover:text-sky-600 disabled:opacity-50 dark:bg-slate-800 dark:text-slate-300"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9" r="1.5" /><path d="M21 15l-5-5L5 20" />
                </svg>
              </button>
            </>
          ) : null}
          <textarea
            value={input}
            maxLength={4000}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(event) => {
              const files = event.clipboardData?.files;
              if (!guest && files?.length) {
                event.preventDefault();
                void addImages(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            rows={2}
            placeholder={t.placeholder}
            disabled={busy}
            className="min-h-[38px] max-h-[72px] min-w-0 flex-1 resize-none rounded-xl border border-slate-200 bg-white/80 px-2.5 py-2 text-[12px] outline-none focus:border-sky-400 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900/70 dark:text-white"
          />
          <button
            type="button"
            onClick={toggleVoice}
            disabled={busy}
            aria-pressed={listening}
            title={locale.toLowerCase().startsWith("zh") ? "语音输入" : "Voice input"}
            className={`relative rounded-xl px-2 py-2 transition disabled:opacity-50 ${
              listening
                ? "bg-rose-500 text-white shadow-lg shadow-rose-500/25"
                : "bg-slate-100 text-slate-500 hover:bg-sky-50 hover:text-sky-600 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            {listening ? <span className="absolute inset-0 animate-ping rounded-xl bg-rose-400/30" /> : null}
            <svg viewBox="0 0 24 24" className="relative h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="9" y="3" width="6" height="10" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3M9 21h6" />
            </svg>
          </button>
          <button
            onClick={() => void send()}
            disabled={busy || (!input.trim() && !images.length)}
            className="rounded-xl bg-sky-500 px-2.5 py-2 text-[12px] font-semibold text-white hover:bg-sky-600 disabled:opacity-50"
          >
            {busy ? "…" : t.send}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- 设置 ---------- */
export function PetSettingsPanel({
  pet, character, t, bootstrap, figure = "big-fish", figureOptions, figureTagline, onFigure,
  outfit, outfitOptions, onOutfit,
  scheme, schemeOptions, onScheme,
  hoverActions, onHoverActions, soundOn, onSound, doubleClickChat, onDoubleClickChat,
  ttsOn, onTts, roamMode, roamLabel, onRoam, userScale, onUserScale, fade, onFade,
  onPatch, onPatchAll, onAdd,
}: BasePanelProps) {
  const router = useRouter();
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const isMobile = typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
  const max = bootstrap.feature?.max_pets ?? 3;

  async function run(fn: () => Promise<void> | void) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
      setMessage(t.settingsSaved);
    } catch {
      setMessage(t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full space-y-2 overflow-y-auto px-2.5 py-2">
      <div>
        <div className="mb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">{t.figure}</div>
        <div className="grid grid-cols-2 gap-1.5">
          {(figureOptions?.length ? figureOptions : (["big-fish", "claude"] as CoopanionFigure[])).map((id) => {
            const item = COOPANION_FIGURE_OPTIONS.find((entry) => entry.id === id);
            if (!item) return null;
            const active = figure === item.id;
            return (
              <button
                key={item.id}
                disabled={busy}
                onClick={() => onFigure?.(item.id)}
                className={`flex items-center gap-1.5 rounded-xl border p-1.5 text-left transition ${
                  active
                    ? "border-sky-400 bg-sky-50 dark:border-sky-400/50 dark:bg-sky-400/10"
                    : "border-slate-200 bg-white/70 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900/50"
                }`}
              >
                <img src={item.thumb} alt="" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
                <span className="min-w-0">
                  <span className="block truncate text-[10px] font-semibold text-slate-800 dark:text-white">
                    {item.id === "big-fish" ? t.figureDeepSeek : t.figureClaude}
                  </span>
                  <span className="block truncate text-[8px] text-slate-400">{item.sub}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[9px] leading-3 text-slate-400">{t.figureHint}</p>
      </div>

      {figure === "big-fish" && onScheme ? (
        <div>
          <div className="mb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">{t.scheme}</div>
          <div className="grid grid-cols-4 gap-1.5">
            {(schemeOptions?.length ? schemeOptions : COOPANION_SCHEME_OPTIONS.map((item) => item.id)).map((id) => {
              const item = COOPANION_SCHEME_OPTIONS.find((entry) => entry.id === id);
              if (!item) return null;
              const active = (scheme ?? "deepseek") === item.id;
              return (
                <button
                  key={item.id}
                  disabled={busy}
                  onClick={() => onScheme(item.id)}
                  className={`flex flex-col items-center rounded-xl border px-0.5 py-1 transition ${
                    active
                      ? "border-sky-400 bg-sky-50 dark:border-sky-400/50 dark:bg-sky-400/10"
                      : "border-slate-200 bg-white/70 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900/50"
                  }`}
                >
                  <img src={`/coopanion/whale/thumbs/${item.id}.png`} alt="" className="h-8 w-8 object-contain" />
                  <span className="mt-0.5 line-clamp-1 text-[8px] text-slate-500 dark:text-slate-300">{item.label}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-[9px] leading-3 text-slate-400">{t.schemeHint}</p>
        </div>
      ) : null}

      {figure === "big-fish" && onOutfit ? (
        <div>
          <div className="mb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">{t.outfit}</div>
          <div className="grid grid-cols-3 gap-1.5">
            {COOPANION_OUTFITS.filter((item) => !outfitOptions || outfitOptions.includes(item.id)).map((item) => {
              const active = (outfit ?? "maid") === item.id;
              return (
                <button
                  key={item.id}
                  disabled={busy}
                  onClick={() => onOutfit(item.id)}
                  className={`flex flex-col items-center rounded-xl border px-1 py-1.5 transition ${
                    active
                      ? "border-sky-400 bg-sky-50 dark:border-sky-400/50 dark:bg-sky-400/10"
                      : "border-slate-200 bg-white/70 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900/50"
                  }`}
                >
                  <img src={`/coopanion/whale/thumbs/${item.id}.png`} alt="" className="h-9 w-9 object-contain" />
                  <span className="mt-0.5 text-[9px] text-slate-500 dark:text-slate-300">{t[item.label]}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {figure === "claude" ? (
        <div className="rounded-xl border border-orange-200/70 bg-orange-50/60 px-2.5 py-2 text-[9px] leading-4 text-orange-700/80 dark:border-orange-400/20 dark:bg-orange-400/10 dark:text-orange-200/80">
          {t.claudeNative}
        </div>
      ) : null}

      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{t.hoverButtons}</span>
          <span className="text-[9px] text-slate-400">{(hoverActions ?? []).length}/{MAX_HOVER_ACTIONS}</span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {PET_HOVER_ACTIONS.map((action) => {
            const active = (hoverActions ?? []).includes(action);
            const full = (hoverActions ?? []).length >= MAX_HOVER_ACTIONS && !active;
            return (
              <button
                key={action}
                type="button"
                disabled={full || busy}
                onClick={() => {
                  const current = hoverActions ?? [];
                  onHoverActions?.(
                    active ? current.filter((item) => item !== action) : [...current, action].slice(0, MAX_HOVER_ACTIONS),
                  );
                }}
                className={`rounded-lg border px-1.5 py-1 text-[9px] transition disabled:opacity-35 ${
                  active
                    ? "border-sky-400 bg-sky-50 text-sky-600 dark:border-sky-400/50 dark:bg-sky-400/10 dark:text-sky-300"
                    : "border-slate-200 bg-white/70 text-slate-500 hover:border-sky-300 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400"
                }`}
              >
                {actionLabel(action, isZh)}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[9px] leading-3 text-slate-400">{t.hoverHint}</p>
      </div>

      <div className="space-y-2 rounded-xl border border-slate-200/80 bg-white/70 p-2 dark:border-slate-700 dark:bg-slate-900/50">
        <label className="block text-[10px] text-slate-600 dark:text-slate-300">
          <span className="mb-0.5 flex items-center justify-between">
            <span>{t.size}</span>
            <span className="text-[9px] text-sky-600 dark:text-sky-300">{Math.round((userScale ?? 1) * 100)}%</span>
          </span>
          <input
            type="range"
            min="50"
            max="300"
            step="5"
            value={Math.round((userScale ?? 1) * 100)}
            onChange={(event) => onUserScale?.(Number(event.target.value) / 100)}
            className="h-1.5 w-full cursor-pointer accent-sky-500"
          />
          <span className="mt-0.5 block text-[8px] leading-3 text-slate-400">{t.sizeHint}</span>
        </label>
        <label className="block text-[10px] text-slate-600 dark:text-slate-300">
          <span className="mb-0.5 flex items-center justify-between">
            <span>{t.fade}</span>
            <span className="text-[9px] text-sky-600 dark:text-sky-300">{Math.round((fade ?? 1) * 100)}%</span>
          </span>
          <input
            type="range"
            min="40"
            max="100"
            step="2"
            value={Math.round((fade ?? 1) * 100)}
            onChange={(event) => onFade?.(Number(event.target.value) / 100)}
            className="h-1.5 w-full cursor-pointer accent-sky-500"
          />
          <span className="mt-0.5 block text-[8px] leading-3 text-slate-400">{t.fadeHint}</span>
        </label>
      </div>

      <div className="space-y-1.5 rounded-xl border border-slate-200/80 bg-white/70 p-2 dark:border-slate-700 dark:bg-slate-900/50">
        <button
          type="button"
          onClick={() => onDoubleClickChat?.(!doubleClickChat)}
          className="flex w-full items-center justify-between gap-2 text-left text-[10px] text-slate-600 dark:text-slate-300"
        >
          <span>{t.doubleClickChat}</span>
          <span className={`relative h-4 w-7 rounded-full transition ${doubleClickChat ? "bg-sky-500" : "bg-slate-300 dark:bg-slate-600"}`}>
            <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${doubleClickChat ? "left-3.5" : "left-0.5"}`} />
          </span>
        </button>
        <div className="text-[8px] leading-3 text-slate-400">{t.doubleClickHint}</div>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => onSound?.(!soundOn)}
            className={`flex-1 rounded-lg border py-1 text-[9px] ${soundOn ? "border-sky-300 bg-sky-50 text-sky-600 dark:border-sky-400/40 dark:bg-sky-400/10 dark:text-sky-300" : "border-slate-200 bg-white/60 text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400"}`}
          >
            {soundOn ? t.soundOn : t.soundOff}
          </button>
          <button
            type="button"
            onClick={onRoam}
            className={`flex-1 rounded-lg border py-1 text-[9px] ${roamMode !== "off" ? "border-sky-300 bg-sky-50 text-sky-600 dark:border-sky-400/40 dark:bg-sky-400/10 dark:text-sky-300" : "border-slate-200 bg-white/60 text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400"}`}
          >
            {t.roam} · {roamLabel ?? t.roamCalm}
          </button>
          <button
            type="button"
            onClick={() => onTts?.(!ttsOn)}
            className={`flex-1 rounded-lg border py-1 text-[9px] ${ttsOn ? "border-sky-300 bg-sky-50 text-sky-600 dark:border-sky-400/40 dark:bg-sky-400/10 dark:text-sky-300" : "border-slate-200 bg-white/60 text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400"}`}
          >
            {t.tts} · {ttsOn ? "ON" : "OFF"}
          </button>
        </div>
        <div className="text-[8px] leading-3 text-slate-400">{t.ttsHint}</div>
      </div>

      <div className="rounded-xl border border-slate-200/80 bg-white/70 px-2.5 py-2 text-[9px] leading-4 text-slate-400 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-500">
        {t.adminManaged}
        <span className="mt-1 block text-slate-500 dark:text-slate-400">{t.settingsScope}</span>
      </div>

      <button
        type="button"
        onClick={() => router.push(petUserSettingsPath())}
        className="w-full rounded-xl border border-sky-200 bg-sky-50/70 py-1.5 text-[10px] font-medium text-sky-700 hover:bg-sky-50 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-200"
      >
        {t.openUserSettings}
      </button>

      <div className="grid grid-cols-2 gap-1.5">
        <button disabled={busy} onClick={() => void run(() => onPatch({ collapsed: !pet.collapsed }))} className="rounded-xl border border-slate-200 bg-white/70 py-1.5 text-[10px] text-slate-600 hover:bg-white dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-300">
          {pet.collapsed ? t.expand : t.collapse}
        </button>
        <button disabled={busy} onClick={() => void run(() => onPatch({ hidden: true }))} className="rounded-xl border border-rose-200 bg-rose-50/60 py-1.5 text-[10px] text-rose-600 hover:bg-rose-50 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-300">
          {t.hideSelf}
        </button>
        <button disabled={busy} onClick={() => void run(() => onPatch({ position_x: 0.98, position_y: 0.98 }))} className="rounded-xl border border-slate-200 bg-white/70 py-1.5 text-[10px] text-slate-600 hover:bg-white dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-300">
          {t.resetPos}
        </button>
        <button
          disabled={busy || isMobile || bootstrap.pets.length >= max}
          onClick={() => void run(() => onAdd("big-fish"))}
          className="rounded-xl border border-sky-200 bg-sky-50/60 py-1.5 text-[10px] text-sky-600 hover:bg-sky-50 disabled:opacity-40 dark:border-sky-400/30 dark:bg-sky-400/10 dark:text-sky-300"
        >
          {t.addPet}
        </button>
      </div>
      <div className="text-[9px] leading-4 text-slate-400">{t.maxPets}</div>
      {message ? <div className="text-center text-[9px] text-slate-400">{message}</div> : null}
      <div className="flex items-center gap-2 rounded-xl bg-slate-50/70 p-2 text-[9px] text-slate-400 dark:bg-slate-800/50">
        <img src={figure === "claude" ? "/coopanion/gpt-claude/thumbs/gpt-claude.png" : petAvatar(character.key)} alt="" className="h-8 w-8 rounded-lg object-contain" />
        <span>{figureTagline || character.tagline}</span>
      </div>
    </div>
  );
}

/* ---------- 小本子 / 友谊 ---------- */
function GuestPanel({ t, title }: { t: ReturnType<typeof petStrings>; title: string }) {
  const router = useRouter();
  const { locale } = useI18n();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
      <div className="text-[15px] font-semibold text-slate-800 dark:text-white">{t.guestTitle}</div>
      <div className="text-[11px] leading-5 text-slate-500 dark:text-slate-400">{title}</div>
      <button
        type="button"
        onClick={() => router.push(`/${locale}/auth/login`)}
        className="w-full rounded-xl bg-sky-500 px-3 py-2 text-[12px] font-semibold text-white hover:bg-sky-600"
      >
        {t.guestYes}
      </button>
    </div>
  );
}

function useNotebook(petId: number, t: ReturnType<typeof petStrings>, enabled = true) {
  const [data, setData] = useState<Notebook | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setData(null);
    fetchNotebook(petId)
      .then((res) => { if (!cancelled) setData(res); })
      .catch(() => { if (!cancelled) setError(t.error); });
    return () => { cancelled = true; };
  }, [petId, t.error, enabled]);
  return { data, error };
}

function PetMemorySection({
  petId, t, onBubble,
}: { petId: number; t: ReturnType<typeof petStrings>; onBubble: (text: string) => void }) {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const [rows, setRows] = useState<PetMemory[]>([]);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchMemories(petId)
      .then((data) => { if (!cancelled) { setRows(data); setLoaded(true); } })
      .catch(() => { if (!cancelled) { setError(t.error); setLoaded(true); } });
    return () => { cancelled = true; };
  }, [petId, t.error]);

  async function add() {
    const content = draft.trim();
    if (!content || busy) return;
    setBusy(true);
    setError("");
    try {
      const row = await addMemory(petId, content);
      setRows((prev) => [row, ...prev]);
      setDraft("");
      onBubble(isZh ? "记住了。" : "Noted.");
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }

  async function save(id: number) {
    const content = editText.trim();
    if (!content || busy) return;
    setBusy(true);
    setError("");
    try {
      const row = await updateMemory(id, content);
      setRows((prev) => prev.map((item) => item.id === id ? row : item));
      setEditing(null);
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: number) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await deleteMemory(id);
      setRows((prev) => prev.filter((item) => item.id !== id));
    } catch {
      setError(t.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 border-t border-slate-200/70 pt-2 dark:border-slate-700/70">
      <div className="mb-1 flex items-center justify-between">
        <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          {isZh ? "它记得的事" : "What it remembers"}
        </div>
        <div className="text-[9px] text-slate-400">{rows.length}/40</div>
      </div>
      <div className="flex items-center gap-1">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void add(); }}
          maxLength={500}
          placeholder={isZh ? "让它记住一件事…" : "Something to remember…"}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white/80 px-2 py-1 text-[10px] outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-900/70 dark:text-white"
        />
        <button
          type="button"
          onClick={() => void add()}
          disabled={busy || !draft.trim()}
          className="rounded-lg bg-sky-500 px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-50"
        >
          {isZh ? "记住" : "Add"}
        </button>
      </div>
      {error ? <div className="mt-1 text-[9px] text-rose-500">{error}</div> : null}
      {!loaded ? <div className="mt-1 text-[9px] text-slate-400">{t.sending}</div> : null}
      {loaded && rows.length === 0 ? (
        <div className="mt-1 text-[9px] text-slate-400">
          {isZh ? "还没有。聊得多了它会自己记；也可以在这里手动写。" : "Nothing yet. It learns as you talk, or add one above."}
        </div>
      ) : null}
      <div className="mt-1 space-y-1">
        {rows.map((row) => (
          <div key={row.id} className="rounded-lg border border-slate-200/70 bg-white/70 px-2 py-1 dark:border-slate-700 dark:bg-slate-900/50">
            {editing === row.id ? (
              <div className="flex items-center gap-1">
                <input
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  maxLength={500}
                  className="min-w-0 flex-1 rounded border border-sky-300 bg-white px-1 py-0.5 text-[10px] outline-none dark:border-sky-400/50 dark:bg-slate-900 dark:text-white"
                />
                <button type="button" onClick={() => void save(row.id)} className="text-[9px] font-semibold text-sky-600">✓</button>
                <button type="button" onClick={() => setEditing(null)} className="text-[9px] text-slate-400">×</button>
              </div>
            ) : (
              <div className="flex items-start gap-1">
                <div className="min-w-0 flex-1 whitespace-pre-wrap text-[10px] leading-4 text-slate-600 dark:text-slate-300">{row.content}</div>
                <button
                  type="button"
                  onClick={() => { setEditing(row.id); setEditText(row.content); }}
                  className="shrink-0 text-[9px] text-slate-400 hover:text-sky-600"
                >
                  {isZh ? "改" : "Edit"}
                </button>
                <button
                  type="button"
                  onClick={() => void remove(row.id)}
                  className="shrink-0 text-[9px] text-slate-400 hover:text-rose-500"
                >
                  {isZh ? "忘" : "Forget"}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function PetNotebookPanel({ pet, t, bootstrap, onBubble }: BasePanelProps) {
  const { data, error } = useNotebook(pet.id, t, !bootstrap.guest);
  if (bootstrap.guest) return <GuestPanel t={t} title={t.guestBody} />;
  if (error) return <div className="p-3 text-[11px] text-rose-500">{error}</div>;
  if (!data) return <div className="p-3 text-[11px] text-slate-400">{t.sending}</div>;
  return (
    <div className="h-full space-y-2 overflow-y-auto px-2.5 py-2">
      <div className="grid grid-cols-3 gap-1.5">
        {[
          [t.days, `${data.days} 天`],
          [t.minutes, `${data.minutes} 分`],
          [t.rounds, `${data.rounds} 轮`],
          [t.pats, `${data.pats} 次`],
          [t.level, data.level],
          [t.mood, angerLabel(data.angry)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200/70 bg-white/70 px-1.5 py-1.5 text-center dark:border-slate-700 dark:bg-slate-900/50">
            <div className="text-[9px] text-slate-400">{label}</div>
            <div className="truncate text-[12px] font-semibold text-slate-800 dark:text-white">{value}</div>
          </div>
        ))}
      </div>
      <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{t.milestones}</div>
      <div className="space-y-1">
        {data.milestones.map((m) => (
          <div key={m.key} className={`flex items-center gap-2 rounded-lg px-2 py-1 text-[10px] ${m.achieved_at ? "bg-sky-50/70 text-sky-700 dark:bg-sky-400/10 dark:text-sky-200" : "bg-slate-50/60 text-slate-400 dark:bg-slate-800/40"}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${m.achieved_at ? "bg-sky-500" : "bg-slate-300"}`} />
            {m.label}
          </div>
        ))}
      </div>
      <PetMemorySection petId={pet.id} t={t} onBubble={onBubble} />
    </div>
  );
}

export function PetFriendsPanel({ pet, t, bootstrap }: BasePanelProps) {
  const { data, error } = useNotebook(pet.id, t, !bootstrap.guest);
  const petName = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of bootstrap.pets) {
      const c = bootstrap.characters.find((item) => item.key === p.character_key);
      map.set(p.id, p.display_name || c?.name || p.character_key);
    }
    return map;
  }, [bootstrap]);
  if (bootstrap.guest) return <GuestPanel t={t} title={t.guestBody} />;
  if (error) return <div className="p-3 text-[11px] text-rose-500">{error}</div>;
  if (!data) return <div className="p-3 text-[11px] text-slate-400">{t.sending}</div>;
  return (
    <div className="h-full space-y-2 overflow-y-auto px-2.5 py-2">
      <div className="text-[10px] leading-4 text-slate-400">{t.friendsHint}</div>
      {data.friendships.length === 0 ? (
        <div className="rounded-xl bg-slate-50/70 p-3 text-[11px] text-slate-400 dark:bg-slate-800/50">{t.noFriends}</div>
      ) : data.friendships.map((f) => (
        <div key={`${f.pet_a_id}-${f.pet_b_id}`} className="rounded-xl border border-slate-200/70 bg-white/70 p-2 dark:border-slate-700 dark:bg-slate-900/50">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 dark:text-slate-200">
            <span className="truncate">{petName.get(f.pet_a_id)} × {petName.get(f.pet_b_id)}</span>
            <span className="text-sky-500">{"♥".repeat(f.hearts)}</span>
          </div>
          <div className="mt-0.5 flex items-center justify-between text-[9px] text-slate-400">
            <span>{f.label}</span>
            <span>{f.points} pt</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
            <div className="h-full rounded-full bg-sky-400" style={{ width: `${Math.min(100, f.points)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------- 额度 ---------- */
export function PetQuotaPanel({ t, bootstrap, pet }: BasePanelProps) {
  if (bootstrap.guest) return <GuestPanel t={t} title={t.guestBody} />;
  const q = bootstrap.quota;
  if (!q) {
    return <div className="p-3 text-[11px] text-slate-400">{t.unlimited}</div>;
  }
  const reqPct = q.requests_limit > 0 ? Math.min(100, (q.requests_used / q.requests_limit) * 100) : 0;
  const tokPct = q.tokens_limit > 0 ? Math.min(100, (q.tokens_used / q.tokens_limit) * 100) : 0;
  return (
    <div className="h-full space-y-3 overflow-y-auto px-3 py-3">
      <div className="rounded-xl border border-slate-200/70 bg-white/70 p-2 dark:border-slate-700 dark:bg-slate-900/50">
        <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-300">
          <span>{t.requests}</span><span>{q.requests_used} / {q.requests_limit}</span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div className="h-full rounded-full bg-sky-400" style={{ width: `${reqPct}%` }} />
        </div>
      </div>
      <div className="rounded-xl border border-slate-200/70 bg-white/70 p-2 dark:border-slate-700 dark:bg-slate-900/50">
        <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-300">
          <span>{t.tokens}</span><span>{q.tokens_used.toLocaleString()} / {q.tokens_limit.toLocaleString()}</span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div className="h-full rounded-full bg-violet-400" style={{ width: `${tokPct}%` }} />
        </div>
      </div>
      <div className="rounded-xl bg-slate-50/70 p-2 text-[9px] leading-4 text-slate-400 dark:bg-slate-800/50">
        <div>{t.resetAt}: {new Date(q.reset_at).toLocaleString()}</div>
        <div className="mt-1">{t.mood}: {angerLabel(pet.anger)} · {t.affection}: {pet.affinity}/100</div>
      </div>
    </div>
  );
}

/* ---------- 快捷摸头 ---------- */
export function usePetPat(
  petId: number,
  t: ReturnType<typeof petStrings>,
  onBubble: (text: string) => void,
  onExpression: (expression: string, ms?: number) => void,
  onPet: (pet: Pet) => void,
) {
  const [busy, setBusy] = useState(false);
  async function pat(action: "pat" | "apologize" = "pat") {
    if (busy) return;
    setBusy(true);
    try {
      const res = await patPet(petId, action);
      onPet(res.pet);
      onBubble(res.line);
      onExpression(action === "apologize" ? "coaxed" : "pat", 2200);
    } catch {
      onBubble(t.error);
    } finally {
      setBusy(false);
    }
  }
  return { pat, busy };
}

/* 面板组件均按命名导出，PetCard 只组合它们。 */
