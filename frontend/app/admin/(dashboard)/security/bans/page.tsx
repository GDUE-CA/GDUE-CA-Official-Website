"use client";

/**
 * /admin/security/bans - 登录防爆破封禁面板
 *
 * - 列表：账号 / 策略(Break-Glass/Normal) / 维度(IP/Fingerprint) / 维度值(脱敏)
 *   / 阶段 / 封禁时间 / 到期时间 / 永久标识 / 操作
 * - 操作：解封（DELETE）、重置阶段（POST reset）— 均带确认弹窗
 * - 空态：暂无封禁记录
 * - 位于 (dashboard) 路由组，自动获得侧边栏与登录态守卫
 */
import { useCallback, useEffect, useState } from "react";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import { Skeleton } from "@/components/ui/skeleton";
import ShieldAlert from "@/assets/icons/status/shield-alert.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
} from "@/components/ui/card";
import { AdminList } from "@/components/admin/shared/AdminList";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";
import { fetchBans, resetBanStage, unbanBan } from "@/lib/api/security";
import type { BanEntry } from "@/types/api";

/** 维度值脱敏：保留首尾各 4 字符，中间以 * 替代；过短则全显示 */
function maskValue(v: string): string {
  if (!v) return "";
  if (v.length <= 8) return v;
  return `${v.slice(0, 4)}${"*".repeat(Math.min(8, v.length - 8))}${v.slice(-4)}`;
}

/** 本地化时间格式化：UTC ISO → 本地展示（失败原样返回） */
function formatTime(iso: string | null, locale: string): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(locale);
  } catch {
    return iso;
  }
}

export default function BansPage() {
  const { t, locale } = useI18n();
  const [bans, setBans] = useState<BanEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // 确认弹窗状态
  const [confirm, setConfirm] = useState<
    | { type: "unban" | "reset"; entry: BanEntry }
    | null
  >(null);
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchBans();
      setBans(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("admin.bans.error"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleUnban(entry: BanEntry) {
    setActing(true);
    setMsg(null);
    try {
      await unbanBan(entry.policy, entry.account, entry.dim, entry.dim_value);
      setMsg(t("admin.bans.success"));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("admin.bans.error"));
    } finally {
      setActing(false);
      setConfirm(null);
    }
  }

  async function handleReset(entry: BanEntry) {
    setActing(true);
    setMsg(null);
    try {
      await resetBanStage({
        policy: entry.policy,
        account: entry.account,
        dim: entry.dim,
        dim_value: entry.dim_value,
      });
      setMsg(t("admin.bans.success"));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("admin.bans.error"));
    } finally {
      setActing(false);
      setConfirm(null);
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("admin.bans.title")} description={t("admin.bans.subtitle")} />

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="space-y-3 p-4" aria-hidden="true">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton className="h-3.5 w-32 shrink-0" />
                  <Skeleton className="h-3.5 flex-1" />
                  <Skeleton className="h-3.5 w-20 shrink-0" />
                </div>
              ))}
            </div>
          ) : error ? (
            <p className="text-sm text-destructive py-8 text-center">{error}</p>
          ) : msg ? (
            <p className="text-sm text-emerald-600 py-4 text-center">{msg}</p>
          ) : bans.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">
              {t("admin.bans.empty")}
            </p>
          ) : (
            <AdminList<BanEntry>
              settingsId="admin.security.bans"
              rows={bans}
              rowKey={(b) => `${b.policy}-${b.account}-${b.dim}-${b.dim_value}-${b.stage}-${b.banned_at}`}              tableClassName="w-full table-fixed text-sm"
              headerCellBaseClassName="px-3 py-3"
              cellBaseClassName="px-3 py-3.5"
              actionsHeader={t("admin.bans.actions")}
              actionsHeaderClassName="w-[14%]"
              mobileTitle={(b) => b.account_label || b.account}
              mobileBadge={(b) =>
                b.permanent ? (
                  <Badge variant="destructive" className="text-xs">
                    <ShieldAlert className="mr-1 h-3 w-3" />
                    {t("admin.bans.permanent")}
                  </Badge>
                ) : b.policy === "break_glass" ? (
                  <Badge variant="destructive" className="text-xs">
                    Break-Glass
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="text-xs">
                    Normal
                  </Badge>
                )
              }
              columns={[
                {
                  key: "account",
                  header: t("admin.bans.account"),
                  headerClassName: "w-[16%]",
                  cellClassName: "font-medium",
                  mobileLabel: t("admin.bans.account"),
                  render: (b) => b.account_label || b.account,
                },
                {
                  key: "policy",
                  header: t("admin.bans.policy"),
                  headerClassName: "w-[12%]",
                  mobileLabel: t("admin.bans.policy"),
                  mobileRender: (b) => (b.policy === "break_glass" ? "Break-Glass" : "Normal"),
                  render: (b) =>
                    b.policy === "break_glass" ? (
                      <Badge variant="destructive" className="text-xs">
                        Break-Glass
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-xs">
                        Normal
                      </Badge>
                    ),
                },
                {
                  key: "dim",
                  header: t("admin.bans.dim"),
                  headerClassName: "w-[12%]",
                  cellClassName: "text-xs text-muted-foreground",
                  mobileLabel: t("admin.bans.dim"),
                  render: (b) => (b.dim === "IP" ? "IP" : "Fingerprint"),
                },
                {
                  key: "dim_value",
                  header: t("admin.bans.dimValue"),
                  headerClassName: "w-[16%]",
                  cellClassName: "font-mono text-xs",
                  mobileLabel: t("admin.bans.dimValue"),
                  mobileMono: true,
                  render: (b) => maskValue(b.dim_value),
                },
                {
                  key: "stage",
                  header: t("admin.bans.stage"),
                  headerClassName: "w-[8%]",
                  cellClassName: "font-mono tabular-nums",
                  mobileLabel: t("admin.bans.stage"),
                  mobileMono: true,
                  render: (b) => b.stage,
                },
                {
                  key: "banned_at",
                  header: t("admin.bans.bannedAt"),
                  headerClassName: "w-[13%]",
                  cellClassName: "text-xs text-muted-foreground",
                  mobileLabel: t("admin.bans.bannedAt"),
                  render: (b) => formatTime(b.banned_at, locale),
                },
                {
                  key: "until",
                  header: t("admin.bans.until"),
                  headerClassName: "w-[13%]",
                  cellClassName: "text-xs text-muted-foreground",
                  mobileLabel: t("admin.bans.until"),
                  render: (b) =>
                    b.permanent || !b.until
                      ? t("admin.bans.permanent")
                      : formatTime(b.until, locale),
                },
              ]}
              actions={(b) => (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirm({ type: "unban", entry: b })}
                  >
                    {t("admin.bans.unban")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirm({ type: "reset", entry: b })}
                  >
                    {t("admin.bans.resetStage")}
                  </Button>
                </>
              )}
            />

          )}
        </CardContent>
      </Card>

      {/* 确认弹窗 */}
      {confirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div
            className="absolute inset-0 bg-black/60"
            onClick={() => !acting && setConfirm(null)}
          />
          <div className="relative w-full max-w-md mx-4 rounded-lg border border-border bg-background shadow-lg p-6">
            <div className="flex items-start gap-3 mb-4">
              <div className="p-2 rounded-md bg-amber-500/10 text-amber-600 shrink-0">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold">
                  {confirm.type === "unban"
                    ? t("admin.bans.unban")
                    : t("admin.bans.resetStage")}
                </h3>
                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
                  {confirm.type === "unban"
                    ? t("admin.bans.unbanConfirm")
                    : t("admin.bans.resetConfirm")}
                </p>
                <p className="text-xs font-mono text-muted-foreground mt-2">
                  {confirm.entry.account_label} · {confirm.entry.dim} ·{" "}
                  {maskValue(confirm.entry.dim_value)}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => setConfirm(null)}
                disabled={acting}
              >
                {t("common.cancel")}
              </Button>
              <Button
                variant="destructive"
                onClick={() =>
                  confirm.type === "unban"
                    ? handleUnban(confirm.entry)
                    : handleReset(confirm.entry)
                }
                disabled={acting}
              >
                {acting && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
                {t("common.confirm")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


