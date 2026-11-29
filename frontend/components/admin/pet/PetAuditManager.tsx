"use client";

/**
 * 网页桌宠后台：问答审计、警告、封禁、MCP 凭据。
 *
 * 只做「看 + 处理」；运营设置（提示词、模型名/网关、装扮库、额度展示）在
 * 同页上方的 PetSettingsManager，避免审计动作顺手改到全站配置。
 * 用户删除的聊天记录在这里仍然可见（deleted_by_user 只是前台隐藏）。
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  adminBanPetUser,
  adminCreateMcpCredential,
  adminMcpCredentials,
  adminPetMessages,
  adminPetWarnings,
  adminRevokeMcpCredential,
  adminUnbanPetUser,
  type McpCredential,
  type PetMessageRow,
  type PetWarningRow,
} from "@/lib/api/pet";

type Tab = "warnings" | "messages" | "mcp";

const text = {
  zh: {
    title: "网页桌宠审计",
    desc: "查看问答记录与警告，处理违规账号，管理外部 MCP 只读凭据。",
    warnings: "警告记录",
    messages: "问答记录",
    mcp: "MCP 凭据",
    empty: "暂无记录。",
    user: "用户",
    reason: "原因",
    detail: "详情",
    time: "时间",
    deleted: "用户已隐藏",
    visible: "可见",
    ban: "封禁 AI 宠物",
    unban: "解除封禁",
    days: "天数",
    banReason: "原因（可选）",
    banned: "已封禁到",
    mcpHint: "外部 MCP 只读公告、活动、页面搜索、通讯录；通讯录必须显式二次确认。写操作、Shell、任意 URL 均不开放。",
    label: "用途说明",
    rate: "每分钟限流",
    scopes: "允许范围",
    create: "生成凭据",
    revoke: "吊销",
    tokenOnce: "凭据只显示一次，请立即复制：",
    scopeNames: { announcements: "公告", activities: "活动", pages: "页面搜索", contacts: "通讯录" },
  },
  en: {
    title: "Web Pet Audit",
    desc: "Review chats and warnings, handle abusive accounts, manage read-only MCP credentials.",
    warnings: "Warnings",
    messages: "Chats",
    mcp: "MCP Credentials",
    empty: "No records.",
    user: "User",
    reason: "Reason",
    detail: "Detail",
    time: "Time",
    deleted: "Hidden by user",
    visible: "Visible",
    ban: "Ban pet AI",
    unban: "Unban",
    days: "Days",
    banReason: "Reason (optional)",
    banned: "Banned until",
    mcpHint: "External MCP can read notices, events, page search, and contacts; contacts require explicit confirmation. No writes, shell, arbitrary URLs, or DB writes.",
    label: "Label",
    rate: "Rate / min",
    scopes: "Scopes",
    create: "Create credential",
    revoke: "Revoke",
    tokenOnce: "This token is shown once. Copy it now:",
    scopeNames: { announcements: "Notices", activities: "Events", pages: "Page search", contacts: "Contacts" },
  },
} as const;

export function PetAuditManager() {
  const { locale } = useI18n();
  const c = text[locale.startsWith("zh") ? "zh" : "en"];
  const [tab, setTab] = useState<Tab>("warnings");
  const [warnings, setWarnings] = useState<PetWarningRow[]>([]);
  const [messages, setMessages] = useState<PetMessageRow[]>([]);
  const [creds, setCreds] = useState<McpCredential[]>([]);
  const [loading, setLoading] = useState(false);
  const [days, setDays] = useState(7);
  const [reason, setReason] = useState("");
  const [label, setLabel] = useState("");
  const [rate, setRate] = useState(60);
  const [scopes, setScopes] = useState<string[]>(["announcements", "activities", "pages", "contacts"]);
  const [newToken, setNewToken] = useState("");
  const [error, setError] = useState("");

  async function load(next: Tab = tab) {
    setLoading(true);
    setError("");
    try {
      if (next === "warnings") setWarnings(await adminPetWarnings(80));
      else if (next === "messages") setMessages(await adminPetMessages(80, true));
      else setCreds(await adminMcpCredentials());
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(tab); }, [tab]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(["warnings", "messages", "mcp"] as Tab[]).map((item) => (
          <Button key={item} size="sm" variant={tab === item ? "default" : "outline"} onClick={() => setTab(item)}>
            {c[item]}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => void load()}>{loading ? "…" : "刷新"}</Button>
      </div>
      {error ? <div className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div> : null}

      {tab === "warnings" ? (
        <Card>
          <CardHeader><CardTitle className="text-base">{c.warnings}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {warnings.length === 0 ? <div className="text-sm text-muted-foreground">{c.empty}</div> : null}
            {warnings.map((w) => (
              <div key={w.id} className="rounded-xl border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={w.severity >= 3 ? "destructive" : "secondary"}>sev {w.severity}</Badge>
                  <span className="font-medium">{w.username ?? `#${w.user_id}`}</span>
                  <span className="text-xs text-muted-foreground">{w.reason}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{new Date(w.created_at).toLocaleString()}</span>
                </div>
                {w.detail ? <div className="mt-1 text-xs text-muted-foreground">{w.detail}</div> : null}
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    className="h-8 w-20"
                    type="number"
                    min={1}
                    max={3650}
                    value={days}
                    onChange={(e) => setDays(Number(e.target.value))}
                  />
                  <Input
                    className="h-8 flex-1"
                    placeholder={c.banReason}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => void adminBanPetUser(w.user_id, days, reason).then(() => load()).catch((e) => setError(String(e)))}
                  >
                    {c.ban}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void adminUnbanPetUser(w.user_id).then(() => load()).catch((e) => setError(String(e)))}
                  >
                    {c.unban}
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {tab === "messages" ? (
        <Card>
          <CardHeader><CardTitle className="text-base">{c.messages}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {messages.length === 0 ? <div className="text-sm text-muted-foreground">{c.empty}</div> : null}
            {messages.map((m) => (
              <div key={m.id} className="rounded-xl border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">{m.role}</Badge>
                  <span className="font-medium text-foreground">{m.username ?? `#${m.user_id}`}</span>
                  <span>{m.safety}</span>
                  {m.deleted_by_user ? <Badge variant="secondary">{c.deleted}</Badge> : <Badge variant="outline">{c.visible}</Badge>}
                  <span className="ml-auto">{new Date(m.created_at).toLocaleString()}</span>
                </div>
                <div className="mt-1 whitespace-pre-wrap break-words text-sm">{m.content}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {tab === "mcp" ? (
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">{c.mcp}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs leading-5 text-muted-foreground">{c.mcpHint}</p>
              <div className="flex flex-wrap gap-2">
                {(["announcements", "activities", "pages", "contacts"] as const).map((scope) => {
                  const active = scopes.includes(scope);
                  return (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => setScopes((prev) => active ? prev.filter((s) => s !== scope) : [...prev, scope])}
                      className={`rounded-full border px-3 py-1 text-xs ${active ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"}`}
                    >
                      {c.scopeNames[scope]}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2">
                <Input className="h-9 w-40" placeholder={c.label} value={label} onChange={(e) => setLabel(e.target.value)} />
                <Input className="h-9 w-28" type="number" min={1} max={600} value={rate} onChange={(e) => setRate(Number(e.target.value))} />
                <Button
                  onClick={() => void adminCreateMcpCredential({ label, rate_limit_per_min: rate, scopes })
                    .then((cred) => {
                      setNewToken(cred.token ?? "");
                      setCreds((prev) => [cred, ...prev]);
                    })
                    .catch((e) => setError(String(e)))}
                >
                  {c.create}
                </Button>
              </div>
              {newToken ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
                  {c.tokenOnce}
                  <div className="mt-1 break-all font-mono">{newToken}</div>
                </div>
              ) : null}
            </CardContent>
          </Card>
          <div className="space-y-2">
            {creds.map((cred) => (
              <div key={cred.id} className="rounded-xl border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{cred.label || `#${cred.id}`}</span>
                  <span className="text-xs text-muted-foreground">{cred.scopes.join(" · ")}</span>
                  <span className="text-xs text-muted-foreground">{cred.rate_limit_per_min}/min</span>
                  {cred.revoked ? <Badge variant="destructive">revoked</Badge> : <Badge variant="outline">active</Badge>}
                  <span className="ml-auto text-xs text-muted-foreground">{new Date(cred.created_at).toLocaleString()}</span>
                </div>
                <div className="mt-2">
                  <Button size="sm" variant="outline" disabled={cred.revoked} onClick={() => void adminRevokeMcpCredential(cred.id).then(() => load()).catch((e) => setError(String(e)))}>
                    {c.revoke}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
