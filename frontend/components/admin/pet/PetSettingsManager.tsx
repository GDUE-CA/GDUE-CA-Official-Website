"use client";

/**
 * /admin/pet 的运营设置：用户端只挑装扮，行为 / 提示词 / 额度 / 模型状态在这里统一管。
 *
 * 设置存 site_config.data["pet"]，不写环境变量、不改表结构；
 * API Key 仍只从部署环境读取，后台只显示「已配置 / 未配置」，避免密钥进数据库。
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  adminPetSettings,
  adminUpdatePetSettings,
  type PetAdminSettings,
  type PetAdminSettingsResponse,
} from "@/lib/api/pet";
import { COOPANION_SCHEME_OPTIONS } from "@/lib/pet/outfits";

const OUTFITS = [
  { id: "maid", zh: "女仆装", en: "Maid" },
  { id: "cape", zh: "冬装 / 披风", en: "Cape" },
  { id: "crew", zh: "店员装", en: "Crew" },
] as const;

const FIGURES = [
  { id: "big-fish", zh: "DeepSeek 大肥鱼", en: "DeepSeek Big Fish", thumb: "/coopanion/whale/thumbs/deepseek.png" },
  { id: "claude", zh: "Claude 娘", en: "Claude Chan", thumb: "/coopanion/gpt-claude/thumbs/gpt-claude.png" },
] as const;

const copy = {
  zh: {
    title: "桌宠运营设置",
    desc: "用户只能选择自己的装扮；行走、大小、提示词、模型和额度由这里统一配置。",
    model: "模型接入",
    modelHint: "API Key 只从部署环境变量读取，后台不保存明文；改 Key 后重启后端生效。",
    live: "真实模型",
    mock: "Mock 模式",
    configured: "已配置",
    missing: "未配置",
    behavior: "行为与显示",
    autoWalk: "新宠物默认自动行走",
    roam: "漫游节奏",
    calm: "安静",
    free: "自由",
    off: "关闭",
    scale: "默认大小",
    maxPets: "每人最多",
    limits: "额度（部署环境）",
    limitsHint: "每日请求、用户 token、全站 token 由环境变量控制；改这里不会动预算。",
    figures: "形象库",
    figuresHint: "允许用户切换的形象；大肥鱼带 8 套配色，Claude 娘使用导入的原画。",
    defaultFigure: "默认形象",
    outfits: "装扮库",
    outfitsHint: "只勾选允许用户选择的装扮；至少保留一套。",
    colors: "配色库",
    colorsHint: "同一只 DeepSeek 大肥鱼的皮肤；换配色不改模型、不改人设。",
    defaultColor: "默认配色",
    defaults: "默认装扮",
    prompt: "系统提示词补充",
    promptHint: "追加到每个角色的系统提示词末尾；安全规则和站点边界仍优先。",
    desktopOnly: "网页版不适用的桌面功能",
    save: "保存设置",
    saved: "已保存",
    error: "保存失败",
    loading: "加载中…",
  },
  en: {
    title: "Pet operations",
    desc: "Users pick only their own outfit; walking, size, prompts, model, and quotas are managed here.",
    model: "Model",
    modelHint: "The API key stays in deployment env vars and is never stored in the database; restart the backend after changing it.",
    live: "Live model",
    mock: "Mock mode",
    configured: "Configured",
    missing: "Missing",
    behavior: "Behavior & display",
    autoWalk: "Auto-walk for new pets",
    roam: "Roam pace",
    calm: "Calm",
    free: "Free",
    off: "Off",
    scale: "Default size",
    maxPets: "Max per user",
    limits: "Quotas (deployment env)",
    limitsHint: "Daily requests, per-user tokens, and global tokens come from env vars; editing here does not change budgets.",
    figures: "Figure library",
    figuresHint: "Figures users may switch between; Big Fish has 8 colors, Claude Chan uses the imported artwork.",
    defaultFigure: "Default figure",
    outfits: "Outfit library",
    outfitsHint: "Only checked outfits are selectable; keep at least one.",
    colors: "Color library",
    colorsHint: "Skins for the same DeepSeek big fish; changing color does not change the model or persona.",
    defaultColor: "Default color",
    defaults: "Default outfit",
    prompt: "System prompt addition",
    promptHint: "Appended to every character prompt; safety and site boundaries still win.",
    desktopOnly: "Desktop-only features not applicable to web",
    save: "Save",
    saved: "Saved",
    error: "Save failed",
    loading: "Loading…",
  },
};

export function PetSettingsManager() {
  const { locale } = useI18n();
  const zh = locale.startsWith("zh");
  const c = zh ? copy.zh : copy.en;
  const [data, setData] = useState<PetAdminSettingsResponse | null>(null);
  const [form, setForm] = useState<PetAdminSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let alive = true;
    adminPetSettings()
      .then((next) => {
        if (!alive) return;
        setData(next);
        setForm(next.settings);
      })
      .catch(() => alive && setMessage(c.error));
    return () => { alive = false; };
  }, [c.error]);

  function patch<K extends keyof PetAdminSettings>(key: K, value: PetAdminSettings[K]) {
    setForm((prev) => prev ? { ...prev, [key]: value } : prev);
  }

  function toggleOutfit(id: string, checked: boolean) {
    if (!form) return;
    const next = checked
      ? [...new Set([...form.outfit_options, id])]
      : form.outfit_options.filter((item) => item !== id);
    if (!next.length) return;
    patch("outfit_options", next);
  }

  function toggleFigure(id: string, checked: boolean) {
    if (!form) return;
    const next = checked
      ? [...new Set([...form.figure_options, id])]
      : form.figure_options.filter((item) => item !== id);
    if (!next.length) return;
    patch("figure_options", next);
    if (!next.includes(form.default_figure)) patch("default_figure", next[0]);
  }

  async function save() {
    if (!form) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await adminUpdatePetSettings(form);
      setForm(result.settings);
      setData((prev) => prev ? { ...prev, settings: result.settings } : prev);
      setMessage(c.saved);
    } catch {
      setMessage(c.error);
    } finally {
      setBusy(false);
    }
  }

  if (!form || !data) {
    return <Card><CardContent className="py-6 text-sm text-muted-foreground">{c.loading}</CardContent></Card>;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{c.title}</CardTitle>
        <p className="text-sm text-muted-foreground">{c.desc}</p>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="rounded-xl border border-border p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">{c.model}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs ${data.model.live ? "bg-emerald-500/10 text-emerald-600" : "bg-amber-500/10 text-amber-600"}`}>
              {data.model.live ? c.live : c.mock}
            </span>
            <span className="text-xs text-muted-foreground">
              API Key: {data.model.api_key_configured ? c.configured : c.missing}
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-muted-foreground">
              {zh ? "模型名" : "Model name"}
              <Input value={form.model_name} placeholder={data.model.name}
                onChange={(e) => patch("model_name", e.target.value)} className="mt-1" />
            </label>
            <label className="text-xs text-muted-foreground">
              {zh ? "网关地址" : "Base URL"}
              <Input value={form.model_base_url} placeholder={data.model.base_url || "https://api.example.com/v1"}
                onChange={(e) => patch("model_base_url", e.target.value)} className="mt-1" />
            </label>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{c.modelHint}</p>
        </div>

        <div>
          <div className="mb-2 text-sm font-semibold">{c.behavior}</div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex items-center justify-between rounded-xl border border-border px-3 py-2 text-sm">
              <span>{c.autoWalk}</span>
              <input type="checkbox" checked={form.auto_walk} onChange={(e) => patch("auto_walk", e.target.checked)} />
            </label>
            <label className="rounded-xl border border-border px-3 py-2 text-sm">
              <span className="mb-1 block">{c.roam}</span>
              <select value={form.roam} onChange={(e) => patch("roam", e.target.value as PetAdminSettings["roam"])} className="w-full bg-transparent">
                <option value="calm">{c.calm}</option>
                <option value="free">{c.free}</option>
                <option value="off">{c.off}</option>
              </select>
            </label>
            <label className="rounded-xl border border-border px-3 py-2 text-sm">
              <span className="mb-1 block">{c.scale} · {Math.round(form.scale * 100)}%</span>
              <input type="range" min={35} max={100} value={Math.round(form.scale * 100)}
                onChange={(e) => patch("scale", Number(e.target.value) / 100)} className="w-full" />
            </label>
            <label className="rounded-xl border border-border px-3 py-2 text-sm">
              <span className="mb-1 block">{c.maxPets}</span>
              <Input type="number" min={1} max={3} value={form.max_pets}
                onChange={(e) => patch("max_pets", Math.min(3, Math.max(1, Number(e.target.value) || 1)))} />
            </label>
          </div>
        </div>

        <div className="rounded-xl border border-border p-3">
          <div className="mb-1 text-sm font-semibold">{c.limits}</div>
          <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div><dt className="text-muted-foreground">daily requests</dt><dd className="font-mono">{data.limits.daily_requests}</dd></div>
            <div><dt className="text-muted-foreground">daily tokens</dt><dd className="font-mono">{data.limits.daily_tokens}</dd></div>
            <div><dt className="text-muted-foreground">global tokens</dt><dd className="font-mono">{data.limits.global_daily_tokens}</dd></div>
            <div><dt className="text-muted-foreground">retention days</dt><dd className="font-mono">{data.limits.retention_days}</dd></div>
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">{c.limitsHint}</p>
        </div>

        <div>
          <div className="mb-2 text-sm font-semibold">{c.figures}</div>
          <p className="mb-2 text-xs text-muted-foreground">{c.figuresHint}</p>
          <div className="grid grid-cols-2 gap-2">
            {FIGURES.map((item) => {
              const active = form.figure_options.includes(item.id);
              return (
                <label key={item.id} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2 py-1.5 text-xs ${active ? "border-sky-400 bg-sky-500/10" : "border-border"}`}>
                  <input type="checkbox" checked={active} onChange={(e) => toggleFigure(item.id, e.target.checked)} />
                  <img src={item.thumb} alt="" className="h-8 w-8 object-contain" />
                  <span className="truncate">{zh ? item.zh : item.en}</span>
                </label>
              );
            })}
          </div>
          <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            {c.defaultFigure}
            <select value={form.default_figure} onChange={(e) => patch("default_figure", e.target.value)} className="rounded border border-border bg-transparent px-2 py-1">
              {FIGURES.filter((item) => form.figure_options.includes(item.id)).map((item) => (
                <option key={item.id} value={item.id}>{zh ? item.zh : item.en}</option>
              ))}
            </select>
          </label>
        </div>

        <div>
          <div className="mb-2 text-sm font-semibold">{c.colors}</div>
          <p className="mb-2 text-xs text-muted-foreground">{c.colorsHint}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {COOPANION_SCHEME_OPTIONS.map((item) => {
              const active = form.scheme_options.includes(item.id);
              return (
                <label key={item.id} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2 py-1.5 text-xs ${active ? "border-sky-400 bg-sky-500/10" : "border-border"}`}>
                  <input type="checkbox" checked={active}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...new Set([...form.scheme_options, item.id])]
                        : form.scheme_options.filter((id) => id !== item.id);
                      if (!next.length) return;
                      patch("scheme_options", next);
                      if (!next.includes(form.default_scheme)) patch("default_scheme", next[0]);
                    }} />
                  <img src={`/coopanion/whale/thumbs/${item.id}.png`} alt="" className="h-7 w-7 object-contain" />
                  <span className="truncate">{item.label}</span>
                </label>
              );
            })}
          </div>
          <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            {c.defaultColor}
            <select value={form.default_scheme} onChange={(e) => patch("default_scheme", e.target.value)} className="rounded border border-border bg-transparent px-2 py-1">
              {COOPANION_SCHEME_OPTIONS.filter((item) => form.scheme_options.includes(item.id)).map((item) => (
                <option key={item.id} value={item.id}>{item.label}</option>
              ))}
            </select>
          </label>
        </div>

        <div>
          <div className="mb-2 text-sm font-semibold">{c.outfits}</div>
          <p className="mb-2 text-xs text-muted-foreground">{c.outfitsHint}</p>
          <div className="flex flex-wrap gap-2">
            {OUTFITS.map((item) => {
              const active = form.outfit_options.includes(item.id);
              return (
                <label key={item.id} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${active ? "border-sky-400 bg-sky-500/10" : "border-border"}`}>
                  <input type="checkbox" checked={active} onChange={(e) => toggleOutfit(item.id, e.target.checked)} />
                  {zh ? item.zh : item.en}
                </label>
              );
            })}
          </div>
          <div className="mt-3 text-sm font-semibold">{c.defaults}</div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.characters.filter((character) => character.key === "big-fish").map((character) => (
              <label key={character.key} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2 py-1.5 text-xs">
                <span className="truncate">{character.name}</span>
                <select
                  value={form.default_outfits[character.key] ?? form.outfit_options[0]}
                  onChange={(e) => patch("default_outfits", { ...form.default_outfits, [character.key]: e.target.value })}
                  className="bg-transparent text-xs"
                >
                  {OUTFITS.filter((item) => form.outfit_options.includes(item.id)).map((item) => (
                    <option key={item.id} value={item.id}>{zh ? item.zh : item.en}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>

        <label className="block">
          <div className="mb-1 text-sm font-semibold">{c.prompt}</div>
          <p className="mb-2 text-xs text-muted-foreground">{c.promptHint}</p>
          <textarea
            value={form.system_prompt}
            onChange={(e) => patch("system_prompt", e.target.value)}
            rows={5}
            className="w-full rounded-xl border border-border bg-background px-3 py-2 font-mono text-sm"
            placeholder={zh ? "例如：回答时优先介绍社团活动，不要主动提其他模型。" : "e.g. Prefer club events; do not mention other models."}
          />
        </label>

        <div className="rounded-xl border border-dashed border-border p-3">
          <div className="mb-1 text-xs font-semibold text-muted-foreground">{c.desktopOnly}</div>
          <div className="flex flex-wrap gap-1.5">
            {data.desktop_only.map((item) => (
              <span key={item} className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{item}</span>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {zh ? "网页端只保留页面内可实现的桌宠能力；这些桌面功能不搬。" : "The web pet only keeps in-page capabilities; these desktop features are intentionally not ported."}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button disabled={busy} onClick={() => void save()}>{c.save}</Button>
          {message ? <span className="text-xs text-muted-foreground">{message}</span> : null}
        </div>
      </CardContent>
    </Card>
  );
}
