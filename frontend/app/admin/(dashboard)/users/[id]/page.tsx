"use client";

/**
 * /admin/users/[id] - 用户详情页
 *
 * - 基本信息卡：账号资料只读展示 + 社团职务（club_position，仅 super_admin 可改，纯展示与权限解耦）
 * - 用户徽章管理：系统徽章只读（跟随角色自动生成）；自定义徽章增删改 + 上下移排序，active 上限 3 枚
 *   需要 badges 模块权限（view 可读 / manage 可写）
 */
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import ArrowLeft from "@/assets/icons/navigation/arrow-left.svg";
import Check from "@/assets/icons/action/check.svg";
import ChevronDown from "@/assets/icons/navigation/chevron-down.svg";
import ChevronUp from "@/assets/icons/navigation/chevron-up.svg";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import Pencil from "@/assets/icons/action/pencil.svg";
import Plus from "@/assets/icons/action/plus.svg";
import Trash2 from "@/assets/icons/action/trash-2.svg";
import X from "@/assets/icons/action/x.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { BadgeChip } from "@/components/user/BadgeChip";
import { ConfirmDialog } from "@/components/admin/shared/ConfirmDialog";
import { fetchUserDetail, updateUser } from "@/lib/api/auth";
import {
  createUserBadge,
  deleteUserBadge,
  fetchUserBadges,
  reorderUserBadges,
  updateUserBadge,
} from "@/lib/api/badges";
import { useEffectivePermissions } from "@/lib/permissions";
import { fetchRolesOverview } from "@/lib/api/roles";
import { adminListAuditLogs } from "@/lib/api/auditLogs";
import type {
  AdminBadgeListOut,
  AdminCustomBadge,
  AuditLogInfo,
  CustomRoleDef,
} from "@/types/api";

const CLUB_POSITIONS = ["president", "vice_president", "member"] as const;

export default function AdminUserDetailPage() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const userId = Number(params.id);
  const { ready, can, role } = useEffectivePermissions();
  const isSuperAdmin = role === "super_admin";

  const [user, setUser] = useState<Awaited<
    ReturnType<typeof fetchUserDetail>
  > | null>(null);
  const [badges, setBadges] = useState<AdminBadgeListOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    "basic" | "groups" | "preview" | "security" | "badges" | "actions"
  >("basic");
  const [roleGroups, setRoleGroups] = useState<CustomRoleDef[]>([]);
  const [modules, setModules] = useState<string[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<number[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogInfo[]>([]);

  const canViewBadges = can("badges", "view");
  const canManageBadges = can("badges", "manage");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const u = await fetchUserDetail(userId);
      setUser(u);
      setSelectedGroupIds(u.custom_role_ids ?? (u.custom_role_id ? [u.custom_role_id] : []));
      try {
        const overview = await fetchRolesOverview();
        setRoleGroups(overview.custom_roles);
        setModules(overview.modules);
      } catch {
        setRoleGroups([]);
        setModules([]);
      }
      try {
        const logs = await adminListAuditLogs({ user_id: userId, page_size: 10 });
        setAuditLogs(logs.items);
      } catch {
        setAuditLogs([]);
      }
      try {
        setBadges(await fetchUserBadges(userId));
      } catch {
        setBadges(null); // 无 badges view 权限时不阻塞基本信息展示
      }
    } catch {
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (ready && Number.isFinite(userId)) load();
  }, [ready, userId, load]);

  function flash(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3000);
  }

  /* ---------- 社团职务（super_admin） ---------- */
  async function handlePositionChange(value: string) {
    if (!user) return;
    setError(null);
    try {
      const updated = await updateUser(user.id, { club_position: value || null });
      setUser(updated);
      // 职务影响系统徽章：重新拉取徽章列表
      fetchUserBadges(user.id).then(setBadges).catch(() => {});
      flash(t("admin.users.detail.positionSaved"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /* ---------- 多用户组（super_admin）---------- */
  async function handleGroupsSave() {
    if (!user) return;
    setError(null);
    try {
      const updated = await updateUser(user.id, { custom_role_ids: selectedGroupIds });
      setUser(updated);
      flash(t("admin.users.detail.positionSaved"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (!ready || loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (notFound || !user) {
    return (
      <div className="space-y-4">
        <BackLink onClick={() => router.push("/admin/users")} label={t("admin.users.detail.back")} />
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            {t("admin.users.detail.notFound")}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <BackLink onClick={() => router.push("/admin/users")} label={t("admin.users.detail.back")} />
        <h1 className="text-2xl font-display font-bold">
          {t("admin.users.detail.title")} · {user.display_name || user.username}
        </h1>
      </div>

      {error && (
        <Card className="border-destructive">
          <CardContent className="py-3 text-sm text-destructive">{error}</CardContent>
        </Card>
      )}
      {notice && (
        <Card className="border-emerald-500/40">
          <CardContent className="py-3 text-sm text-emerald-600 dark:text-emerald-400">
            {notice}
          </CardContent>
        </Card>
      )}

      {/* 分页签：基本信息 / 用户组绑定 / 权限预览 / 安全记录 / 徽章 / 账号操作 */}
      <div className="flex gap-1 border-b border-border overflow-x-auto">
        {(
          [
            ["basic", t("admin.users.detail.basicInfo")],
            ["groups", "用户组绑定"],
            ["preview", "权限预览"],
            ["security", "安全记录"],
            ["badges", "徽章"],
            ["actions", "账号操作"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`px-3 py-2 text-sm border-b-2 ${
              activeTab === key
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 基本信息 */}
      {activeTab === "basic" && (
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{t("admin.users.detail.basicInfo")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-sm">
            <InfoRow label={t("admin.users.colDisplayName")} value={user.display_name || user.username} />
            <InfoRow label="ID" value={`@${user.username} (#${user.id})`} mono />
            <InfoRow label={t("admin.users.colRealName")} value={user.real_name || "—"} />
            <InfoRow label={t("admin.users.colStudentId")} value={user.student_id || "—"} mono />
            <InfoRow label={t("admin.users.colPhone")} value={user.phone || "—"} mono />
            <InfoRow label={t("admin.users.colEmail")} value={user.email} />
            <div className="space-y-1">
              <dt className="text-xs text-muted-foreground">{t("admin.users.colRole")}</dt>
              <dd>
                <Badge variant="outline">{t(`admin.users.roles.${user.role}`)}</Badge>
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs text-muted-foreground">{t("admin.users.colStatus")}</dt>
              <dd>
                <Badge
                  variant={user.is_active ? "outline" : "secondary"}
                  className={user.is_active ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}
                >
                  {user.is_active ? t("admin.users.statusActive") : t("admin.users.statusDisabled")}
                </Badge>
              </dd>
            </div>
            {/* 社团职务：纯展示层，与权限解耦；仅 super_admin 可修改，变更写审计 */}
            <div className="space-y-1 sm:col-span-2">
              <dt className="text-xs text-muted-foreground">
                {t("admin.users.detail.clubPosition")}
              </dt>
              <dd>
                {isSuperAdmin ? (
                  <select
                    value={user.club_position ?? ""}
                    onChange={(e) => handlePositionChange(e.target.value)}
                    className="h-9 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm max-md:h-11"
                    aria-label={t("admin.users.detail.clubPosition")}
                  >
                    <option value="">{t("admin.users.detail.positionNone")}</option>
                    {CLUB_POSITIONS.map((p) => (
                      <option key={p} value={p}>
                        {t(`admin.users.detail.positions.${p}`)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-sm">
                    {user.club_position
                      ? t(`admin.users.detail.positions.${user.club_position}`)
                      : t("admin.users.detail.positionNone")}
                  </span>
                )}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      )}

      {/* 用户组绑定：多组按 allow > readonly > deny 合并 */}
      {activeTab === "groups" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">权限与用户组</CardTitle>
            <CardDescription>
              可同时归入多个自定义用户组；任一允许优先，其次只读，全部拒绝才拒绝。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {isSuperAdmin ? (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  {roleGroups.length === 0 && (
                    <p className="text-sm text-muted-foreground">暂无自定义用户组</p>
                  )}
                  {roleGroups.map((g) => (
                    <label key={g.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={selectedGroupIds.includes(g.id)}
                        onChange={(e) =>
                          setSelectedGroupIds((prev) =>
                            e.target.checked
                              ? [...prev, g.id]
                              : prev.filter((id) => id !== g.id)
                          )
                        }
                      />
                      {g.name}
                    </label>
                  ))}
                </div>
                <Button onClick={handleGroupsSave} size="sm">保存用户组</Button>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                当前用户组：{user.custom_role_name || "默认内置角色"}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* 权限预览：按 allow > readonly > deny 合并所选用户组，叠加账号级覆盖 */}
      {activeTab === "preview" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">权限预览</CardTitle>
            <CardDescription>
              仅做前端预演，最终以服务端校验为准；覆盖矩阵优先于用户组默认。
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2">
              {modules.map((mod) => {
                const actions = user.permission_overrides?.[mod] ??
                  selectedGroupIds.reduce<string[]>((best, id) => {
                    const group = roleGroups.find((g) => g.id === id);
                    const cur = group?.permissions?.[mod] ?? [];
                    if (cur.includes("manage")) return ["view", "manage"];
                    if (cur.includes("view") && !best.includes("manage")) return ["view"];
                    return best;
                  }, []);
                const label = actions.includes("manage")
                  ? "允许（可管理）"
                  : actions.includes("view")
                    ? "只读"
                    : "拒绝";
                return (
                  <div key={mod} className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-mono text-xs">{mod}</span>
                    <Badge variant="outline">{label}</Badge>
                  </div>
                );
              })}
              {modules.length === 0 && (
                <p className="text-sm text-muted-foreground">暂无可展示的模块清单</p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 安全记录：该账号最近的操作审计 */}
      {activeTab === "security" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">安全记录</CardTitle>
            <CardDescription>最近 10 条与该账号相关的操作审计。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {auditLogs.length === 0 && (
              <p className="text-muted-foreground">暂无审计记录</p>
            )}
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 py-2 last:border-0"
              >
                <span className="font-mono text-xs">{log.action}</span>
                <span className="text-xs text-muted-foreground">
                  {log.ip || "—"} · {new Date(log.created_at).toLocaleString()}
                </span>
              </div>
            ))}
            <div className="pt-2 text-xs text-muted-foreground">
              实名状态：{user.realname_verified ? "已实名" : "未实名"} ·
              强制改密：{user.must_change_password ? "是" : "否"}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 账号操作 */}
      {activeTab === "actions" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">账号操作</CardTitle>
            <CardDescription>高风险操作会写入审计日志，请确认对象无误。</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <InfoRow label="创建时间" value={new Date(user.created_at).toLocaleString()} />
            <InfoRow label="账号状态" value={user.is_active ? "启用" : "停用"} />
            {isSuperAdmin && (
              <Button
                size="sm"
                variant={user.is_active ? "destructive" : "default"}
                onClick={async () => {
                  try {
                    const updated = await updateUser(user.id, { is_active: !user.is_active });
                    setUser(updated);
                    flash(user.is_active ? "账号已停用" : "账号已启用");
                  } catch (e) {
                    setError(e instanceof Error ? e.message : String(e));
                  }
                }}
              >
                {user.is_active ? "停用账号" : "启用账号"}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* 用户徽章管理 */}
      {activeTab === "badges" && canViewBadges && badges && (
        <BadgePanel
          userId={user.id}
          data={badges}
          canManage={canManageBadges}
          onChanged={(b) => setBadges(b)}
          onError={(msg) => setError(msg)}
          onNotice={flash}
        />
      )}
    </div>
  );
}

function BackLink({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick} className="gap-1 max-md:h-11">
      <ArrowLeft className="h-4 w-4" />
      {label}
    </Button>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={mono ? "font-mono text-xs" : ""}>{value}</dd>
    </div>
  );
}

/* ==================== 用户徽章管理板块 ==================== */

interface BadgePanelProps {
  userId: number;
  data: AdminBadgeListOut;
  canManage: boolean;
  onChanged: (b: AdminBadgeListOut) => void;
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
}

const emptyForm = { name: "", emoji: "", bg_color: "#6366f1", text_color: "#ffffff" };

function BadgePanel({ userId, data, canManage, onChanged, onError, onNotice }: BadgePanelProps) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState(emptyForm);

  const activeCount = data.custom.filter((b) => b.is_active).length;
  const limitReached = activeCount >= data.custom_limit;

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    onError("");
    try {
      await fn();
      onChanged(await fetchUserBadges(userId));
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handleCreate() {
    if (!form.name.trim()) return;
    run(async () => {
      await createUserBadge(userId, {
        name: form.name.trim(),
        emoji: form.emoji.trim() || null,
        bg_color: form.bg_color,
        text_color: form.text_color,
      });
      setForm(emptyForm);
      setAdding(false);
      onNotice(t("admin.badges.saved"));
    });
  }

  function handleUpdate(id: number) {
    run(async () => {
      await updateUserBadge(userId, id, {
        name: editForm.name.trim(),
        emoji: editForm.emoji.trim() || null,
        bg_color: editForm.bg_color,
        text_color: editForm.text_color,
      });
      setEditingId(null);
      onNotice(t("admin.badges.saved"));
    });
  }

  /** 删除徽章：组件化确认（替代原生 confirm） */
  const [pendingDelete, setPendingDelete] = useState<AdminCustomBadge | null>(null);

  function handleDelete(b: AdminCustomBadge) {
    setPendingDelete(b);
  }

  function runDelete() {
    const target = pendingDelete;
    if (!target) return;
    setPendingDelete(null);
    run(() => deleteUserBadge(userId, target.id));
  }

  function handleToggle(b: AdminCustomBadge) {
    run(() => updateUserBadge(userId, b.id, { is_active: !b.is_active }));
  }

  /** 上下移：本地交换后整体提交 id 数组（后端校验集合一致） */
  function handleMove(index: number, dir: -1 | 1) {
    const list = [...data.custom];
    const j = index + dir;
    if (j < 0 || j >= list.length) return;
    [list[index], list[j]] = [list[j], list[index]];
    // 乐观刷新
    onChanged({ ...data, custom: list });
    run(() => reorderUserBadges(userId, list.map((b) => b.id)));
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t("admin.badges.title")}</CardTitle>
        <CardDescription>{t("admin.badges.limit", { limit: data.custom_limit })}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* 系统徽章：只读 */}
        <div className="space-y-2">
          <Label>{t("admin.badges.systemTitle")}</Label>
          <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2.5 min-h-10">
            {data.system_key ? (
              <BadgeChip badge={{ type: "system", key: data.system_key }} />
            ) : (
              <span className="text-xs text-muted-foreground">{t("admin.badges.systemNone")}</span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t("admin.badges.systemHint")}</p>
        </div>

        {/* 自定义徽章 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Label>{t("admin.badges.customTitle")}</Label>
            {canManage && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy || limitReached || adding}
                onClick={() => setAdding(true)}
                className="gap-1 max-md:h-11"
                title={limitReached ? t("admin.badges.limitReached", { limit: data.custom_limit }) : undefined}
              >
                <Plus className="h-4 w-4" />
                {t("admin.badges.add")}
              </Button>
            )}
          </div>
          {limitReached && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {t("admin.badges.limitReached", { limit: data.custom_limit })}
            </p>
          )}

          <ul className="space-y-2">
            {data.custom.length === 0 && !adding && (
              <li className="text-xs text-muted-foreground py-2">{t("admin.badges.empty")}</li>
            )}
            {data.custom.map((b, idx) => (
              <li
                key={b.id}
                className="flex items-center gap-2 flex-wrap rounded-md border border-border px-3 py-2"
              >
                {editingId === b.id ? (
                  <BadgeForm
                    value={editForm}
                    onChange={setEditForm}
                    idPrefix={`badge-edit-${b.id}`}
                  />
                ) : (
                  <>
                    <BadgeChip
                      badge={{
                        type: "custom",
                        id: b.id,
                        name: b.name,
                        emoji: b.emoji,
                        bg_color: b.bg_color,
                        text_color: b.text_color,
                      }}
                    />
                    <span
                      className={`text-[10px] ${b.is_active ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}
                    >
                      {b.is_active ? t("admin.badges.active") : t("admin.badges.inactive")}
                    </span>
                  </>
                )}

                {canManage && (
                  <span className="ml-auto flex items-center gap-1">
                    {editingId === b.id ? (
                      <>
                        <Button size="icon" variant="ghost" disabled={busy} onClick={() => handleUpdate(b.id)} aria-label="save" className="max-md:h-11 max-md:w-11">
                          <Check className="h-4 w-4" />
                        </Button>
                        <Button size="icon" variant="ghost" disabled={busy} onClick={() => setEditingId(null)} aria-label="cancel" className="max-md:h-11 max-md:w-11">
                          <X className="h-4 w-4" />
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button size="icon" variant="ghost" disabled={busy || idx === 0} onClick={() => handleMove(idx, -1)} aria-label={t("admin.badges.moveUp")} title={t("admin.badges.moveUp")} className="max-md:h-11 max-md:w-11">
                          <ChevronUp className="h-4 w-4" />
                        </Button>
                        <Button size="icon" variant="ghost" disabled={busy || idx === data.custom.length - 1} onClick={() => handleMove(idx, 1)} aria-label={t("admin.badges.moveDown")} title={t("admin.badges.moveDown")} className="max-md:h-11 max-md:w-11">
                          <ChevronDown className="h-4 w-4" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(b.id);
                            setEditForm({
                              name: b.name,
                              emoji: b.emoji ?? "",
                              bg_color: b.bg_color,
                              text_color: b.text_color,
                            });
                          }}
                          aria-label={t("admin.badges.edit")}
                          title={t("admin.badges.edit")}
                          className="max-md:h-11 max-md:w-11"
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => handleToggle(b)}
                          className="text-xs max-md:h-11"
                        >
                          {b.is_active ? t("admin.badges.deactivate") : t("admin.badges.activate")}
                        </Button>
                        <Button size="icon" variant="ghost" disabled={busy} onClick={() => handleDelete(b)} aria-label={t("admin.badges.delete")} title={t("admin.badges.delete")} className="max-md:h-11 max-md:w-11">
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </>
                    )}
                  </span>
                )}
              </li>
            ))}

            {/* 新增表单 */}
            {adding && (
              <li className="rounded-md border border-dashed border-border px-3 py-3 space-y-3">
                <BadgeForm value={form} onChange={setForm} idPrefix="badge-new" />
                <div className="flex items-center gap-2">
                  <Button size="sm" disabled={busy || !form.name.trim()} onClick={handleCreate} className="max-md:h-11">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    {t("admin.badges.save")}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setAdding(false); setForm(emptyForm); }} className="max-md:h-11">
                    {t("admin.badges.cancel")}
                  </Button>
                </div>
              </li>
            )}
          </ul>
        </div>
      </CardContent>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
        title={t("admin.badges.deleteConfirm", {
          name: pendingDelete?.name ?? "",
        })}
        tone="danger"
        confirmLabel={t("admin.badges.delete")}
        onConfirm={runDelete}
        busy={busy}
      />
    </Card>
  );
}

/** 徽章编辑表单：名称 + emoji + 背景色 + 文字色（name 仅纯文字/emoji，后端剥除 HTML） */
function BadgeForm({
  value,
  onChange,
  idPrefix,
}: {
  value: typeof emptyForm;
  onChange: (v: typeof emptyForm) => void;
  idPrefix: string;
}) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full">
      <div className="space-y-1 col-span-2 sm:col-span-1">
        <Label htmlFor={`${idPrefix}-name`} className="text-xs">{t("admin.badges.name")}</Label>
        <Input
          id={`${idPrefix}-name`}
          value={value.name}
          maxLength={32}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          placeholder={t("admin.badges.namePlaceholder")}
          className="h-9 max-md:h-11"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-emoji`} className="text-xs">{t("admin.badges.emoji")}</Label>
        <Input
          id={`${idPrefix}-emoji`}
          value={value.emoji}
          maxLength={8}
          onChange={(e) => onChange({ ...value, emoji: e.target.value })}
          placeholder={t("admin.badges.emojiPlaceholder")}
          className="h-9 max-md:h-11"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-bg`} className="text-xs">{t("admin.badges.bgColor")}</Label>
        <input
          id={`${idPrefix}-bg`}
          type="color"
          value={value.bg_color}
          onChange={(e) => onChange({ ...value, bg_color: e.target.value })}
          className="h-9 w-full rounded-md border border-input bg-background cursor-pointer max-md:h-11"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-fg`} className="text-xs">{t("admin.badges.textColor")}</Label>
        <input
          id={`${idPrefix}-fg`}
          type="color"
          value={value.text_color}
          onChange={(e) => onChange({ ...value, text_color: e.target.value })}
          className="h-9 w-full rounded-md border border-input bg-background cursor-pointer max-md:h-11"
        />
      </div>
    </div>
  );
}
