"use client";

/**
 * 网页 AI 桌宠总层。
 *
 * - 身体 200×200、无卡片外框，可在整个视口里走动；
 * - 面板贴着身体侧边展开，不把宠物装进窗口；
 * - 桌面最多 3 只，手机只显示 1 只；
 * - 每只独立上下文（后端按 pet_id + character_key 区分）；
 * - 自动行走默认开启，整个视口内移动，打开聊天 / 设置 / 导航时暂停；
 * - 监听站内事件：新公告、新活动、登录、表单失败、页面切换。
 *
 * 不使用原生窗口能力：不跳出浏览器、不置顶、不鼠标穿透。
 */
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/provider";
import {
  createPet,
  fetchPetBootstrap,
  patPet,
  updatePet,
  type Pet,
  type PetBootstrap,
  type Quota,
} from "@/lib/api/pet";
import { angerExpression } from "@/lib/pet/assets";
import { petAllowedOnPath } from "@/lib/pet/access";
import { petStrings } from "@/lib/pet/strings";
import { PetCard, PET_FOOT, PET_H, PET_W, type PetBubbleItem, type PetTab } from "./PetCard";
import { PetOnboarding, type PetOnboardingPrefs } from "./PetOnboarding";
import { readPetPrefs, savePetPrefs, type PetWalk } from "@/lib/pet/prefs";

const SITE_KEY = "gdueca:pet:site";
const SEEN_KEY = "gdueca:pet:seen";
const POS_KEY = "gdueca:pet:guest-position";
type PetWalkPrefs = PetWalk;

const GUEST_PET: Pet = {
  id: 0,
  character_key: "big-fish",
  display_name: null,
  position_x: 0.98,
  position_y: 0.98,
  order_index: 0,
  auto_walk: true,
  collapsed: false,
  hidden: false,
  anger: 0,
  affinity: 0,
  warnings: 0,
};

type Spot = { x: number; y: number };

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function readGuestPosition(): Spot {
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (!raw) return { x: 0.98, y: 0.98 };
    const parsed = JSON.parse(raw) as Partial<Spot>;
    if (typeof parsed.x === "number" && typeof parsed.y === "number") {
      return { x: clamp01(parsed.x), y: clamp01(parsed.y) };
    }
  } catch {
    /* ignore */
  }
  return { x: 0.98, y: 0.98 };
}

export function PetLayer() {
  const pathname = usePathname();
  const { locale } = useI18n();
  const t = petStrings(locale);
  // 手机和 iPad 这类触屏窄设备只显示一只；二合一 Windows 有鼠标时仍按桌面多宠。
  const isMobile = useMediaQuery("(max-width: 1023px), (hover: none) and (pointer: coarse)");

  const [boot, setBoot] = useState<PetBootstrap | null>(null);
  const [pets, setPets] = useState<Pet[]>([]);
  const [positions, setPositions] = useState<Record<number, Spot>>({});
  const [expressions, setExpressions] = useState<Record<number, string>>({});
  const [bubbleItems, setBubbleItems] = useState<Record<number, PetBubbleItem[]>>({});
  const [openId, setOpenId] = useState<number | null>(null);
  const [tab, setTab] = useState<PetTab>("chat");
  const [disabled, setDisabled] = useState(false);
  const [navPaused, setNavPaused] = useState(false);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const [onboarding, setOnboarding] = useState(false);
  const [walkPref, setWalkPref] = useState<PetWalkPrefs>("normal");

  const bubbleTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const bubbleSeq = useRef(0);
  const exprTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const saveTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const petsRef = useRef(pets);
  const prevPath = useRef(pathname);
  const bootRef = useRef<PetBootstrap | null>(null);

  useEffect(() => { petsRef.current = pets; }, [pets]);
  useEffect(() => { bootRef.current = boot; }, [boot]);

  const dismissBubble = useCallback((petId: number, id: number) => {
    const key = `${petId}:${id}`;
    if (bubbleTimers.current[key]) {
      clearTimeout(bubbleTimers.current[key]);
      delete bubbleTimers.current[key];
    }
    setBubbleItems((prev) => {
      const next = (prev[petId] ?? []).filter((item) => item.id !== id);
      return { ...prev, [petId]: next };
    });
  }, []);

  const showBubble = useCallback((petId: number, text: string, ms = 3200, kind: PetBubbleItem["kind"] = "say") => {
    const id = ++bubbleSeq.current;
    setBubbleItems((prev) => ({
      ...prev,
      [petId]: [...(prev[petId] ?? []), { id, text, kind }].slice(-3),
    }));
    const key = `${petId}:${id}`;
    if (bubbleTimers.current[key]) clearTimeout(bubbleTimers.current[key]);
    bubbleTimers.current[key] = setTimeout(() => {
      dismissBubble(petId, id);
    }, ms);
  }, [dismissBubble]);

  // 整站都是桌宠的桌面，但管理后台、登录/实名和 API 不是；
  // 用户设置属于用户自己的桌面，桌宠可以留在那里。
  const hiddenRoute = !petAllowedOnPath(pathname);

  /* ---------- 初始化 ---------- */
  useEffect(() => {
    let cancelled = false;
    fetchPetBootstrap()
      .then((data) => {
        if (cancelled) return;
        setBoot(data);
        const firstPets = data.guest
          ? [{ ...GUEST_PET, position_x: readGuestPosition().x, position_y: readGuestPosition().y }]
          : data.pets;
        setPets(firstPets);
        const spots: Record<number, Spot> = {};
        for (const pet of firstPets) {
          spots[pet.id] = { x: pet.position_x ?? 0.98, y: pet.position_y ?? 0.98 };
        }
        setPositions(spots);
        // 首次进入（按账号维度）展示初始化；称呼直接来自账号昵称。
        if (!data.guest && data.user) {
          const saved = readPetPrefs(data.user.id);
          if (saved) setWalkPref(saved.walk);
          else setOnboarding(true);
        }
        // 登录 / 登出跨越：上一次是游客，这次是登录 → 登录事件
        const seen = localStorage.getItem(SEEN_KEY);
        const now = data.guest ? "guest" : "user";
        if (seen === "guest" && now === "user" && firstPets.length) {
          const petId = firstPets[0].id;
          setExpressions((prev) => ({ ...prev, [petId]: "greet" }));
          showBubble(petId, t.online);
          window.setTimeout(() => {
            setExpressions((prev) => {
              const next = { ...prev };
              delete next[petId];
              return next;
            });
          }, 3200);
        }
        localStorage.setItem(SEEN_KEY, now);
      })
      .catch((err) => {
        if (cancelled) return;
        const status = (err as { status?: number }).status;
        if (status === 404) setDisabled(true);
      });
    return () => { cancelled = true; };
  }, [t.online]);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    onResize();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);

  useEffect(() => {
    const bubbles = bubbleTimers.current;
    const expressions = exprTimers.current;
    const saves = saveTimers.current;
    return () => {
      for (const timer of Object.values(bubbles)) clearTimeout(timer);
      for (const timer of Object.values(expressions)) clearTimeout(timer);
      for (const timer of Object.values(saves)) clearTimeout(timer);
    };
  }, []);

  const showExpression = useCallback((petId: number, expression: string, ms = 2200) => {
    setExpressions((prev) => ({ ...prev, [petId]: expression }));
    if (exprTimers.current[petId]) clearTimeout(exprTimers.current[petId]);
    exprTimers.current[petId] = setTimeout(() => {
      setExpressions((prev) => {
        const next = { ...prev };
        delete next[petId];
        return next;
      });
    }, ms);
  }, []);

  const applyEvent = useCallback((type: string, title?: string) => {
    const current = petsRef.current;
    if (!current.length) return;
    const expression =
      type === "new_announcement" ? "happy"
      : type === "new_activity" ? "happy"
      : type === "login" ? "greet"
      : type === "form_success" ? "happy"
      : type === "form_failure" ? "pout"
      : type === "page_change" ? "listening"
      : "happy";
    const line =
      type === "new_announcement" ? `有新公告：${title ?? ""}`.trim()
      : type === "new_activity" ? `有新活动：${title ?? ""}`.trim()
      : type === "login" ? "你回来啦。"
      : type === "form_success" ? "提交成功，我看到了。"
      : type === "form_failure" ? "这里好像还没填好。"
      : type === "page_change" ? "换了个页面，我跟着你。"
      : "";
    for (const pet of current) {
      showExpression(pet.id, expression, type === "page_change" ? 1600 : 2600);
      if (line) showBubble(pet.id, line);
    }
  }, [showBubble, showExpression]);

  /* ---------- 站内事件 ---------- */
  useEffect(() => {
    if (!boot?.site) return;
    try {
      const raw = localStorage.getItem(SITE_KEY);
      const prev = raw ? JSON.parse(raw) as { announcement?: { id: number } | null; activity?: { id: number } | null } : null;
      if (prev?.announcement?.id && boot.site.announcement?.id && prev.announcement.id !== boot.site.announcement.id) {
        applyEvent("new_announcement", boot.site.announcement.title);
      }
      if (prev?.activity?.id && boot.site.activity?.id && prev.activity.id !== boot.site.activity.id) {
        applyEvent("new_activity", boot.site.activity.title);
      }
      localStorage.setItem(SITE_KEY, JSON.stringify(boot.site));
    } catch {
      /* ignore */
    }
  }, [boot?.site, applyEvent]);

  useEffect(() => {
    if (!boot) return;
    const onCustom = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string; title?: string }>).detail;
      if (!detail?.type) return;
      if (detail.type === "nav-open") { setNavPaused(true); return; }
      if (detail.type === "nav-close") { setNavPaused(false); return; }
      applyEvent(detail.type.replace(/-/g, "_"), detail.title);
    };
    const onSessionExpired = () => {
      if (bootRef.current?.guest) return;
      setOpenId(null);
      fetchPetBootstrap().then((data) => setBoot(data)).catch(() => undefined);
    };
    const onInvalid = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("form")) {
        applyEvent("form_failure");
      }
    };
    window.addEventListener("gdueca:pet-event", onCustom);
    window.addEventListener("gdueca:session-expired", onSessionExpired);
    document.addEventListener("invalid", onInvalid, true);
    return () => {
      window.removeEventListener("gdueca:pet-event", onCustom);
      window.removeEventListener("gdueca:session-expired", onSessionExpired);
      document.removeEventListener("invalid", onInvalid, true);
    };
  }, [boot, applyEvent]);

  useEffect(() => {
    if (!pathname) return;
    if (prevPath.current && prevPath.current !== pathname) applyEvent("page_change");
    prevPath.current = pathname;
  }, [pathname, applyEvent]);

  /* ---------- 自动行走 ---------- */
  // 走动、拖拽、抛掷全部交给 Coopanion 身体自己做；这里只保留宠物可见性。
  const visiblePets = useMemo(() => {
    const shown = pets.filter((pet) => !pet.hidden);
    return isMobile ? shown.slice(0, 1) : shown;
  }, [pets, isMobile]);

  const paused = navPaused || openId !== null;

  /* ---------- 交互 ---------- */
  const patchPet = useCallback(async (petId: number, patch: Partial<Pet>) => {
    setPets((prev) => prev.map((pet) => pet.id === petId ? { ...pet, ...patch } : pet));
    if (typeof patch.position_x === "number" && typeof patch.position_y === "number") {
      setPositions((prev) => ({ ...prev, [petId]: { x: patch.position_x!, y: patch.position_y! } }));
    }
    if (bootRef.current?.guest || petId === 0) {
      if (typeof patch.position_x === "number" && typeof patch.position_y === "number") {
        try { localStorage.setItem(POS_KEY, JSON.stringify({ x: patch.position_x, y: patch.position_y })); } catch { /* ignore */ }
      }
      return;
    }
    try {
      const updated = await updatePet(petId, patch);
      setPets((prev) => prev.map((pet) => pet.id === petId ? updated : pet));
    } catch {
      showBubble(petId, t.error);
      fetchPetBootstrap().then((data) => {
        setBoot(data);
        setPets(data.guest ? [GUEST_PET] : data.pets);
      }).catch(() => undefined);
    }
  }, [showBubble, t.error]);

  const patchAll = useCallback(async (patch: Partial<Pet>) => {
    const targets = petsRef.current;
    setPets((prev) => prev.map((pet) => ({ ...pet, ...patch })));
    await Promise.all(targets.map(async (pet) => {
      if (bootRef.current?.guest || pet.id === 0) return;
      try {
        await updatePet(pet.id, patch);
      } catch {
        showBubble(pet.id, t.error);
      }
    }));
  }, [showBubble, t.error]);

  const movePet = useCallback((petId: number, x: number, y: number, commit: boolean) => {
    setPositions((prev) => ({ ...prev, [petId]: { x: clamp01(x), y: clamp01(y) } }));
    if (!commit) return;
    if (saveTimers.current[petId]) clearTimeout(saveTimers.current[petId]);
    saveTimers.current[petId] = setTimeout(() => {
      void patchPet(petId, { position_x: clamp01(x), position_y: clamp01(y) });
    }, 120);
  }, [patchPet]);

  const handleTap = useCallback(async (pet: Pet) => {
    if (bootRef.current?.guest || pet.id === 0) {
      showBubble(pet.id, t.guestTitle);
      showExpression(pet.id, "pat", 1600);
      return;
    }
    showExpression(pet.id, "pat", 1800);
    try {
      const res = await patPet(pet.id, "pat");
      setPets((prev) => prev.map((item) => item.id === pet.id ? res.pet : item));
      showBubble(pet.id, res.line);
      if (res.pet.anger >= 90) showExpression(pet.id, "redhot", 2400);
    } catch {
      showBubble(pet.id, t.error);
    }
  }, [showBubble, showExpression, t.error, t.guestTitle]);

  const handleApologize = useCallback(async (pet: Pet) => {
    if (bootRef.current?.guest || pet.id === 0) {
      showBubble(pet.id, t.guestTitle);
      return;
    }
    try {
      const res = await patPet(pet.id, "apologize");
      setPets((prev) => prev.map((item) => item.id === pet.id ? res.pet : item));
      showBubble(pet.id, res.line);
      showExpression(pet.id, "coaxed", 2400);
    } catch {
      showBubble(pet.id, t.error);
    }
  }, [showBubble, showExpression, t.error, t.guestTitle]);

  const handleAdd = useCallback(async (characterKey: string) => {
    if (bootRef.current?.guest) {
      const guest = petsRef.current[0];
      if (guest) showBubble(guest.id, t.guestBody);
      return;
    }
    if (isMobile) {
      const first = petsRef.current[0];
      if (first) showBubble(first.id, t.maxPets);
      return;
    }
    const max = bootRef.current?.feature?.max_pets ?? 3;
    if (petsRef.current.length >= max) {
      const first = petsRef.current[0];
      if (first) showBubble(first.id, t.maxPets);
      return;
    }
    try {
      const created = await createPet(characterKey);
      setPets((prev) => [...prev, created]);
      setPositions((prev) => ({ ...prev, [created.id]: { x: created.position_x, y: created.position_y } }));
      showBubble(created.id, t.guestTitle === "我还不认识你呢" ? "你好，我是新来的。" : "Hello, I'm new here.");
    } catch {
      const first = petsRef.current[0];
      if (first) showBubble(first.id, t.error);
    }
  }, [isMobile, showBubble, t.error, t.guestBody, t.maxPets, t.guestTitle]);

  const setQuota = useCallback((quota: Quota) => {
    setBoot((prev) => prev ? { ...prev, quota } : prev);
  }, []);

  const completeOnboarding = useCallback((prefs: PetOnboardingPrefs) => {
    const user = bootRef.current?.user;
    savePetPrefs(user?.id, prefs);
    setWalkPref(prefs.walk);
    setOnboarding(false);
    const first = petsRef.current.find((pet) => !pet.hidden);
    if (first) {
      const isZh = locale.toLowerCase().startsWith("zh");
      const nickname = user?.display_name || user?.username || (isZh ? "同学" : "friend");
      showBubble(first.id, isZh ? `好，${nickname}，以后就这么叫你了。` : `Okay, ${nickname}. That's what I'll call you.`, 3600);
      showExpression(first.id, "happy", 1800);
    }
  }, [locale, showBubble, showExpression]);

  const skipOnboarding = useCallback(() => {
    const prefs: PetOnboardingPrefs = { persona: "gentle", walk: "normal" };
    savePetPrefs(bootRef.current?.user?.id, prefs);
    setWalkPref(prefs.walk);
    setOnboarding(false);
  }, []);

  const hiddenAll = visiblePets.length === 0;
  const noExpandedPet = visiblePets.every((pet) => pet.collapsed);

  if (disabled || hiddenRoute || !boot || !boot.enabled || viewport.w === 0) return null;

  const nodes = visiblePets.map((pet) => {
    // 网页端只有一只 DeepSeek 大肥鱼；旧数据里的其他 character_key 只保留为历史配色，
    // 不改变形象、称呼和提示词入口。
    const character = boot.characters.find((item) => item.key === "big-fish") ?? boot.characters[0];
    if (!character) return null;
    const spot = positions[pet.id] ?? { x: pet.position_x, y: pet.position_y };
    const maxX = Math.max(1, viewport.w - PET_W);
    const maxY = Math.max(1, viewport.h - PET_H - PET_FOOT);
    return (
      <PetCard
        key={pet.id}
        pet={pet}
        character={character}
        t={t}
        bootstrap={boot}
        left={spot.x * maxX}
        top={spot.y * maxY}
        viewportW={viewport.w}
        viewportH={viewport.h}
        guest={Boolean(boot.guest)}
        open={openId === pet.id}
        tab={tab}
        bubbles={bubbleItems[pet.id] ?? []}
        expression={expressions[pet.id] ?? angerExpression(pet.anger)}
        paused={paused}
        walk={walkPref}
        onMove={(x, y, commit) => movePet(pet.id, x, y, commit)}
        onOpen={(nextTab) => { setOpenId(pet.id); setTab(nextTab); }}
        onClose={() => setOpenId(null)}
        onTab={setTab}
        onTap={() => void handleTap(pet)}
        onApologize={() => void handleApologize(pet)}
        onExpand={() => void patchPet(pet.id, { collapsed: false })}
        onPatch={(patch) => void patchPet(pet.id, patch)}
        onPatchAll={patchAll}
        onAdd={handleAdd}
        onBubble={(text) => showBubble(pet.id, text)}
        onUserBubble={(text) => showBubble(pet.id, text, 5200, "user")}
        onDismissBubble={(id) => dismissBubble(pet.id, id)}
        onExpression={(expression, ms) => showExpression(pet.id, expression, ms)}
        onQuota={setQuota}
        onPet={(next) => setPets((prev) => prev.map((item) => item.id === next.id ? next : item))}
      />
    );
  });

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[60]" aria-live="polite">
      <style>{`
        @keyframes pet-breathe {
          0%, 100% { transform: translateY(0) scale(1); }
          50% { transform: translateY(-3px) scale(1.01); }
        }
        .pet-breathe { animation: pet-breathe 4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .pet-breathe { animation: none; }
        }
      `}</style>
      {nodes}
      {onboarding && boot.user ? (
        <PetOnboarding
          nickname={boot.user.display_name || boot.user.username || ""}
          locale={locale}
          onDone={completeOnboarding}
          onSkip={skipOnboarding}
        />
      ) : null}
      {hiddenAll || noExpandedPet ? (
        <button
          type="button"
          onClick={() => { void patchAll({ hidden: false, collapsed: false }); }}
          className="pointer-events-auto fixed bottom-4 right-4 rounded-full border border-sky-200/80 bg-white/85 px-3 py-2 text-[11px] font-semibold text-sky-600 shadow-lg shadow-sky-900/10 backdrop-blur-xl hover:bg-white dark:border-sky-400/30 dark:bg-slate-900/85 dark:text-sky-300"
        >
          {t.summon}
        </button>
      ) : null}
    </div>,
    document.body,
  );
}
