"use client";

/**
 * 后台「在线会话」面板（/admin/security/sessions）
 *
 * - 数据源：login_sessions 表（登录时落库，认证中间件滑动续期写 last_active_at），
 *   不额外维护第二份在线状态——踢出即写 revoked，下一次请求就失效。
 * - 能力：关键字（账号 / 邮箱 / IP / 设备）+「仅看在线」+ 最近活动窗口 + 服务端分页；
 *   强制下线需 security manage（普通 admin 只能看）。
 * - 交互沿用后台既有约定：筛选/页码写 URL、ConfirmDialog 二次确认、notify 胶囊通知、
 *   AdminList（列设置 / 密度 / 吸顶 / 全屏 / 移动端卡片）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Search from "@/assets/icons/action/search.svg";
import Smartphone from "@/assets/icons/status/smartphone.svg";
import RefreshCw from "@/assets/icons/action/refresh-cw.svg";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { notify } from "@/components/ui/notice";
import { AdminList } from "@/components/admin/shared/AdminList";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";
import { ConfirmDialog } from "@/components/admin/shared/ConfirmDialog";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import { FormattedUserActionTime } from "@/components/shared/FormattedUserActionTime";
import { useEffectivePermissions } from "@/lib/permissions";
import { useI18n } from "@/i18n/provider";
import { fetchAdminSessions, revokeAdminSession } from "@/lib/api/security";
import type { AdminSession } from "@/types/api";

const PAGE_SIZE = 20;
/** 最近活动窗口选项（分钟）：0 = 不限 */
const IDLE_OPTIONS = [0, 30, 120, 1440] as const;

export function SessionsManager() {
  const { t, locale } = useI18n();
  const { can } = useEffectivePermissions();
  const canManage = can("security", "manage");

  // 筛选与页码写进 URL：刷新/分享/前进后退都能还原同一屏
  const listQuery = useListQuery(
    ["q", "active", "idle", "page"] as const,
    { active: "1", idle: "0", page: "1" }
  );
  const query = listQuery.values.q;
  const activeOnly = listQuery.values.active !== "0";
  const idleMinutes = Number(listQuery.values.idle) || 0;
  const page = Math.max(1, Number(listQuery.values.page) || 1);

  // 输入框即时反馈用的草稿值，防抖 300ms 后才提交到 URL
  const [q, setQ] = useState(query);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  function handleSearchInput(value: string) {
    setQ(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => listQuery.setMany({ q: value, page: "" }), 300);
  }

  const [items, setItems] = useState<AdminSession[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AdminSession | null>(null);
  const [revoking, setRevoking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminSessions({
        q: query.trim() || undefined,
        active_only: activeOnly,
        idle_minutes: idleMinutes || undefined,
        page,
        page_size: PAGE_SIZE,
      });
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setLoading(false);
    }
  }, [query, activeOnly, idleMinutes, page, t]);

  useEffect(() => {
    load();
  }, [load]);

  // 卸载时清掉未触发的搜索防抖
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  async function runRevoke(sess: AdminSession) {
    setRevoking(true);
    try {
      const res = await revokeAdminSession(sess.id);
      notify({
        kind: res.current_kicked ? "warning" : "success",
        message: res.current_kicked
          ? t("admin.sessions.revokedSelf")
          : t("admin.sessions.revoked"),
      });
      setRevokeTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.error"));
    } finally {
      setRevoking(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  /** 地点按界面语言取对应字段，缺一侧就回落到另一侧 */
  function locationOf(s: AdminSession): string {
    const zh = locale.startsWith("zh");
    const primary = zh ? s.location_zh : s.location_en;
    const fallback = zh ? s.location_en : s.location_zh;
    return primary || fallback || t("admin.sessions.unknownLocation");
  }

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title={t("admin.sessions.title")}
        description={t("admin.sessions.subtitle")}
        actions={
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-4 w-4" />
            {t("common.refresh")}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-48 max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => handleSearchInput(e.target.value)}
            placeholder={t("admin.sessions.searchPlaceholder")}
            className="pl-8"
          />
        </div>
        <div className="flex rounded-md border border-input overflow-hidden">
          {([true, false] as const).map((v) => (
            <button
              key={String(v)}
              type="button"
              onClick={() => listQuery.setMany({ active: v ? "1" : "0", page: "" })}
              className={`px-3 h-9 text-sm transition-colors ${
                activeOnly === v
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-accent text-muted-foreground"
              }`}
            >
              {v ? t("admin.sessions.onlyActive") : t("admin.sessions.allSessions")}
            </button>
          ))}
        </div>
        <div className="flex rounded-md border border-input overflow-hidden">
          {IDLE_OPTIONS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => listQuery.setMany({ idle: String(m), page: "" })}
              className={`px-3 h-9 text-sm transition-colors ${
                idleMinutes === m
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-accent text-muted-foreground"
              }`}
            >
              {t(`admin.sessions.idle.${m}`)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <p className="text-sm text-destructive bg-destructive/10 px-3 py-2 rounded-md">{error}</p>
      )}

      <Card>
        <CardContent className="p-0">
          <AdminList<AdminSession>
            settingsId="admin.security.sessions"
            rows={items}
            rowKey={(s) => s.id}
            loading={loading}
            empty={t("admin.sessions.empty")}
            tableClassName="w-full table-fixed text-sm"
            headerCellBaseClassName="px-3 py-3"
            cellBaseClassName="px-3 py-3.5"
            mobileTitle={(s) => s.real_name || s.username}
            mobileBadge={(s) =>
              s.is_current ? (
                <Badge className="text-xs">{t("admin.sessions.current")}</Badge>
              ) : s.revoked ? (
                <Badge variant="secondary" className="text-xs">
                  {t("admin.sessions.revokedBadge")}
                </Badge>
              ) : undefined
            }
            actionsHeader={canManage ? t("admin.activities.actions") : undefined}
            actionsHeaderClassName="w-[14%]"
            columns={[
              {
                key: "account",
                header: t("admin.sessions.account"),
                headerClassName: "w-[18%]",
                mobileLabel: t("admin.sessions.account"),
                render: (s) => (
                  <div className="min-w-0">
                    <p className="truncate font-medium" title={s.username}>
                      {s.real_name || s.username}
                      {s.is_current && (
                        <Badge className="ml-1.5 align-middle text-[10px]">
                          {t("admin.sessions.current")}
                        </Badge>
                      )}
                    </p>
                    <p className="truncate text-xs text-muted-foreground" title={s.email ?? ""}>
                      @{s.username}
                      {s.email ? ` · ${s.email}` : ""}
                    </p>
                  </div>
                ),
              },
              {
                key: "device",
                header: t("admin.sessions.device"),
                headerClassName: "w-[22%]",
                cellClassName: "text-xs",
                mobileLabel: t("admin.sessions.device"),
                render: (s) => (
                  <div className="flex items-start gap-1.5 min-w-0">
                    <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="truncate" title={s.device_name}>
                        {s.device_name}
                      </p>
                      {s.device_model && s.device_model !== s.device_name && (
                        <p className="truncate text-muted-foreground" title={s.device_model}>
                          {s.device_model}
                        </p>
                      )}
                    </div>
                  </div>
                ),
              },
              {
                key: "ip",
                header: t("admin.sessions.ip"),
                headerClassName: "w-[18%]",
                cellClassName: "text-xs",
                mobileLabel: t("admin.sessions.ip"),
                render: (s) => (
                  <div className="min-w-0 font-mono">
                    <p className="truncate" title={s.ip ?? ""}>
                      {s.ip || "—"}
                    </p>
                    <p className="truncate text-muted-foreground" title={locationOf(s)}>
                      {locationOf(s)}
                    </p>
                  </div>
                ),
              },
              {
                key: "last_active_at",
                header: t("admin.sessions.lastActive"),
                headerClassName: "w-[14%]",
                cellClassName: "text-xs text-muted-foreground",
                mobileLabel: t("admin.sessions.lastActive"),
                render: (s) => <FormattedUserActionTime utcIso={s.last_active_at} />,
              },
              {
                key: "login_at",
                header: t("admin.sessions.loginAt"),
                headerClassName: "w-[14%]",
                cellClassName: "text-xs text-muted-foreground",
                mobileLabel: t("admin.sessions.loginAt"),
                render: (s) => <FormattedUserActionTime utcIso={s.login_at} />,
              },
              {
                key: "remember",
                header: t("admin.sessions.remember"),
                headerClassName: "w-[10%]",
                cellClassName: "text-xs text-muted-foreground",
                mobileLabel: t("admin.sessions.remember"),
                render: (s) =>
                  s.remember_device ? t("admin.sessions.rememberYes") : t("admin.sessions.rememberNo"),
              },
            ]}
            actions={
              canManage
                ? (s) =>
                    s.revoked ? (
                      <span className="text-xs text-muted-foreground">—</span>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setRevokeTarget(s)}
                      >
                        {t("admin.sessions.revoke")}
                      </Button>
                    )
                : undefined
            }
          />
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => listQuery.setValue("page", String(Math.max(1, page - 1)))}
          >
            {t("common.prevPage")}
          </Button>
          <span className="text-muted-foreground">
            {page} / {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => listQuery.setValue("page", String(Math.min(totalPages, page + 1)))}
          >
            {t("common.nextPage")}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={!!revokeTarget}
        onOpenChange={(next) => {
          if (!next) setRevokeTarget(null);
        }}
        title={t("admin.sessions.revokeTitle")}
        description={t("admin.sessions.revokeConfirm", {
          device: revokeTarget?.device_name ?? "",
        })}
        confirmLabel={t("admin.sessions.revoke")}
        tone="danger"
        busy={revoking}
        onConfirm={() => {
          if (revokeTarget) return runRevoke(revokeTarget);
        }}
      />
    </div>
  );
}
