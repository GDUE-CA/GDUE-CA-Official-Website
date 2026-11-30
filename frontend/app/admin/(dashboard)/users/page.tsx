"use client";

/**
 * /admin/users - 人员管理
 *
 * - 筛选（搜索/角色/状态）+ 状态启停 + 重置密码 + 权限矩阵 + 创建账号（Dialog）
 * - 所有角色可见自己的信息并可编辑；super_admin 可管理所有人
 */
import { Suspense, useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import Trash2 from "@/assets/icons/action/trash-2.svg";
import Plus from "@/assets/icons/action/plus.svg";
import Pencil from "@/assets/icons/action/pencil.svg";
import Power from "@/assets/icons/action/power.svg";
import PowerOff from "@/assets/icons/action/power-off.svg";
import ShieldCheck from "@/assets/icons/status/shield-check.svg";
import Shield from "@/assets/icons/status/shield.svg";
import UserPen from "@/assets/icons/user/user-pen.svg";
import UserRound from "@/assets/icons/user/user-round.svg";
import KeyRound from "@/assets/icons/status/key-round.svg";
import SlidersHorizontal from "@/assets/icons/action/sliders-horizontal.svg";
import IdCard from "@/assets/icons/status/id-card.svg";
import { useI18n } from "@/i18n/provider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  SelectControl,
  SettingsRow,
  SettingsSection,
  Switch,
  TextFieldRow,
} from "@/components/ui/hig";
import { AdminPageHeader } from "@/components/admin/shared/AdminPageHeader";
import {
  listUsers,
  batchUpdateUsers,
  deleteUser,
  updateUser,
  fetchMe,
} from "@/lib/api/auth";
import { fetchRolesOverview } from "@/lib/api/roles";
import { BatchBar } from "@/components/admin/review/BatchBar";
import { useBatchSelection } from "@/components/admin/review/useBatchSelection";
import { AdminList } from "@/components/admin/shared/AdminList";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import { ConfirmDialog } from "@/components/admin/shared/ConfirmDialog";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import { UserFilterBar, type UserFilters } from "@/components/admin/users/UserFilterBar";
import { UserCreateDialog } from "@/components/admin/users/UserCreateDialog";
import { ResetPasswordDialog } from "@/components/admin/users/ResetPasswordDialog";
import { PermissionMatrixDialog } from "@/components/admin/users/PermissionMatrixDialog";
import type { AdminUser, AdminRole, CustomRoleDef, UserUpdatePayload } from "@/types/api";

export default function UsersPage() {
  // 页面使用 useSearchParams（筛选 URL 化），包一层 Suspense 边界以满足静态渲染要求
  return (
    <Suspense fallback={null}>
      <UsersPageInner />
    </Suspense>
  );
}

function UsersPageInner() {
  const { t } = useI18n();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [myId, setMyId] = useState<number | null>(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [isBreakGlass, setIsBreakGlass] = useState(false);
  const [loading, setLoading] = useState(true);

  // P0-2：搜索 / 角色 / 启用状态写进 URL（?q=&role=&active=），刷新与分享都能还原
  const query = useListQuery(["q", "role", "active"] as const, { role: "all", active: "all" });
  const filters = useMemo<UserFilters>(
    () => ({ q: query.values.q, role: query.values.role, active: query.values.active }),
    [query.values],
  );
  function setFilters(next: UserFilters) {
    query.setMany({ q: next.q, role: next.role, active: next.active });
  }
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<AdminUser | null>(null);
  const [editForm, setEditForm] = useState<UserUpdatePayload>({});
  // 自定义角色组选项（仅 super_admin 加载，用于行内编辑分配）
  const [customRoles, setCustomRoles] = useState<CustomRoleDef[]>([]);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  /** 删除确认：普通账号弹一次确认，Break-Glass 账号额外要求逐字输入用户名 */
  const [delTarget, setDelTarget] = useState<{ id: number; name: string } | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
  const [permTarget, setPermTarget] = useState<AdminUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 筛选防抖触发
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstRender = useRef(true);

  const load = useCallback(async (f?: UserFilters) => {
    const filter = f;
    setLoading(true);
    setError(null);
    try {
      const me = await fetchMe();
      setMyId(me.id);
      setIsSuperAdmin(me.role === "super_admin");
      setIsBreakGlass(!!me.is_break_glass);
      const canList = me.role !== "member";
      if (me.role === "super_admin") {
        // 自定义角色组选项（行内编辑分配用；失败不阻塞主列表）
        fetchRolesOverview()
          .then((ov) => setCustomRoles(ov.custom_roles))
          .catch(() => setCustomRoles([]));
      }
      if (canList) {
        const list = await listUsers({
          q: filter?.q || undefined,
          role: filter && filter.role !== "all" ? filter.role : undefined,
          is_active:
            filter && filter.active !== "all" ? filter.active === "active" : undefined,
        });
        // 非 super_admin 不展示 super_admin 账号
        setUsers(me.role === "super_admin" ? list : list.filter((u) => u.role !== "super_admin"));
      } else {
        setUsers([me]);
      }
    } catch {
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(filters);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => load(filters), 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  function startEdit(u: AdminUser) {
    setEditTarget(u);
    setEditForm({
      username: u.username,
      real_name: u.real_name,
      student_id: u.student_id ?? undefined,
      phone: u.phone ?? undefined,
      role: u.role as AdminRole,
      is_active: u.is_active,
      // 自定义角色组：仅 super_admin 提交（0 = 清除）；非超管编辑自己时不携带该字段
      ...(isSuperAdmin ? { custom_role_id: u.custom_role_id ?? 0 } : {}),
    });
    setError(null);
  }

  function cancelEdit() {
    setEditTarget(null);
    setEditForm({});
  }

  async function handleSaveEdit(id: number) {
    setSaving(true);
    setError(null);
    try {
      await updateUser(id, editForm);
      setEditTarget(null);
      setEditForm({});
      await load(filters);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: number) {
    const target = users.find((u) => u.id === id);
    setDelTarget({ id, name: target?.username ?? `#${id}` });
  }

  /** DangerConfirm 确认后执行；Break-Glass 场景的额外校验已由输入用户名承担 */
  async function runDelete() {
    if (!delTarget) return;
    const id = delTarget.id;
    setDeletingId(id);
    setError(null);
    try {
      await deleteUser(id);
      setDelTarget(null);
      await load(filters);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeletingId(null);
    }
  }

  async function handleToggleActive(u: AdminUser, next: boolean) {
    setTogglingId(u.id);
    setError(null);
    try {
      await updateUser(u.id, { is_active: next });
      await load(filters);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTogglingId(null);
    }
  }

  function roleBadge(role: string) {
    if (role === "member")
      return (
        <Badge variant="outline" className="gap-1">
          <UserRound className="h-3 w-3" />
          {t("admin.users.roles.member")}
        </Badge>
      );
    if (role === "super_admin")
      return (
        <Badge variant="default" className="gap-1">
          <ShieldCheck className="h-3 w-3" />
          {t("admin.users.roles.super_admin")}
        </Badge>
      );
    if (role === "admin")
      return (
        <Badge variant="secondary" className="gap-1">
          <Shield className="h-3 w-3" />
          {t("admin.users.roles.admin")}
        </Badge>
      );
    return (
      <Badge variant="outline" className="gap-1">
        <UserPen className="h-3 w-3" />
        {t("admin.users.roles.editor")}
      </Badge>
    );
  }

  const canEdit = (u: AdminUser) => isSuperAdmin || u.id === myId;
  const canDelete = (u: AdminUser) => isSuperAdmin && u.id !== myId;
  const canResetPwd = (u: AdminUser) => isSuperAdmin && u.id !== myId;
  const canPerm = (u: AdminUser) =>
    isSuperAdmin && u.id !== myId && u.role !== "super_admin";
  const canToggleActive = (u: AdminUser) => isSuperAdmin && u.id !== myId;

  // 批量启停：仅 super_admin 可选他人（自己不可选，后端同样拒绝含自己的请求）
  const [batching, setBatching] = useState(false);
  const selection = useBatchSelection(users, canToggleActive);

  /** 批量停用是破坏性操作，先组件化确认；批量启用不拦 */
  const [pendingDisableIds, setPendingDisableIds] = useState<number[] | null>(null);

  async function handleBatch(next: boolean, presetIds?: number[]) {
    const ids = presetIds ?? [...selection.selected];
    if (ids.length === 0) return;
    setPendingDisableIds(null);
    setBatching(true);
    setError(null);
    try {
      await batchUpdateUsers(ids, next);
      selection.clear();
      await load(filters);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBatching(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        title={t("admin.users.title")}
        description={
          isSuperAdmin ? t("admin.users.subtitleSuper") : t("admin.users.subtitle")
        }
        actions={
          isSuperAdmin ? (
            <Button className="h-11 w-full sm:h-9 sm:w-auto" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              {t("admin.users.create")}
            </Button>
          ) : undefined
        }
      />

      {/* 筛选栏（可查看全员时显示） */}
      {!loading && users.length > 0 && (
        <UserFilterBar filters={filters} onChange={setFilters} />
      )}

      {error && (
        <Card className="border-destructive">
          <CardContent className="py-3 text-sm text-destructive">
            {error}
          </CardContent>
        </Card>
      )}

      {/* 用户列表 */}
      {loading ? (
        <Card>
          <CardContent className="p-0">
            {/* V1.0 P0-3：加载态骨架（桌面 6 行 / 移动 3 卡），与空态区分 */}
            <AdminList<AdminUser>
              loading
              rows={[]}
              rowKey={(u) => u.id}
              columns={[]}
              mobileTitle={() => null}
            />
          </CardContent>
        </Card>
      ) : users.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            {filters.q || filters.role !== "all" || filters.active !== "all"
              ? t("admin.users.emptyFiltered")
              : t("admin.users.empty")}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <AdminList<AdminUser>
              settingsId="admin.users"
              rows={users}
              rowKey={(u) => u.id}
              tableClassName="w-full table-fixed text-sm"
              selectable={isSuperAdmin}
              selectedKeys={selection.selected}
              allSelected={selection.allSelected}
              indeterminate={selection.someSelected && !selection.allSelected}
              onToggleAll={selection.toggleAll}
              onToggleOne={(u) => selection.toggle(u.id)}
              isRowSelectable={(u) => canToggleActive(u)}
              selectAllLabel={t("admin.users.batchSelected", { count: selection.selected.size })}
              checkboxAriaLabel={(u) => u.username}
              actionsHeader={t("admin.users.colActions")}
              actionsHeaderClassName="w-[13%]"
              mobileTitle={(u) => (
                <>
                  {u.username}
                  {u.id === myId && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      ({t("admin.users.you")})
                    </span>
                  )}
                </>
              )}
              mobileBadge={(u) => roleBadge(u.role)}
              columns={[
                {
                  key: "username",
                  sortable: true,
                  alwaysVisible: true,
                  header: t("admin.users.colDisplayName"),
                  headerClassName: "w-[12%]",
                  cellClassName: "truncate font-medium",
                  mobileLabel: t("admin.users.colDisplayName"),
                  render: (u) => u.username,
                },
                {
                  key: "real_name",
                  sortable: true,
                  header: t("admin.users.colRealName"),
                  headerClassName: "w-[11%]",
                  cellClassName: "truncate",
                  mobileLabel: t("admin.users.colRealName"),
                  render: (u) => u.real_name,
                },
                {
                  key: "student_id",
                  sortable: true,
                  header: t("admin.users.colStudentId"),
                  headerClassName: "w-[11%]",
                  cellClassName: "truncate font-mono text-xs",
                  mobileLabel: t("admin.users.colStudentId"),
                  mobileMono: true,
                  render: (u) => u.student_id,
                },
                {
                  key: "phone",
                  header: t("admin.users.colPhone"),
                  headerClassName: "w-[13%]",
                  cellClassName: "truncate font-mono text-xs",
                  mobileLabel: t("admin.users.colPhone"),
                  mobileMono: true,
                  render: (u) => u.phone,
                },
                {
                  key: "email",
                  sortable: true,
                  header: t("admin.users.colEmail"),
                  headerClassName: "w-[15%]",
                  cellClassName: "truncate text-muted-foreground",
                  mobileLabel: t("admin.users.colEmail"),
                  render: (u) => u.email,
                },
                {
                  key: "role",
                  sortable: true,
                  header: t("admin.users.colRole"),
                  headerClassName: "w-[14%]",
                  mobileLabel: t("admin.users.colRole"),
                  render: (u) => (
                    <span className="inline-flex flex-wrap items-center gap-1">
                      {roleBadge(u.role)}
                      {u.custom_role_name && (
                        <Badge
                          variant="outline"
                          className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                        >
                          {u.custom_role_name}
                        </Badge>
                      )}
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: t("admin.users.colStatus"),
                  sortValue: (u) => (u.is_active ? 1 : 0),
                  headerClassName: "w-[10%]",
                  mobileLabel: t("admin.users.colStatus"),
                  mobileRender: (u) =>
                    u.is_active
                      ? t("admin.users.statusActive")
                      : t("admin.users.statusDisabled"),
                  render: (u) =>
                    canToggleActive(u) ? (
                      <Switch
                        checked={u.is_active}
                        disabled={togglingId === u.id}
                        onChange={(next) => handleToggleActive(u, next)}
                        label={t("admin.users.colStatus")}
                      />
                    ) : (
                      <Badge
                        variant={u.is_active ? "outline" : "secondary"}
                        className={
                          u.is_active
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-muted-foreground"
                        }
                      >
                        {u.is_active
                          ? t("admin.users.statusActive")
                          : t("admin.users.statusDisabled")}
                      </Badge>
                    ),
                },
              ]}
              actions={(u) => (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    asChild
                    title={t("admin.users.detailBtn")}
                    aria-label={t("admin.users.detailBtn")}
                  >
                    <Link href={`/admin/users/${u.id}`}>
                      <IdCard className="h-4 w-4" />
                    </Link>
                  </Button>
                  {canEdit(u) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => startEdit(u)}
                      aria-label={t("admin.users.editBtn")}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                  {canPerm(u) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setPermTarget(u)}
                      title={t("admin.users.permBtn")}
                      aria-label={t("admin.users.permBtn")}
                    >
                      <SlidersHorizontal className="h-4 w-4" />
                    </Button>
                  )}
                  {canResetPwd(u) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setResetTarget(u)}
                      title={t("admin.users.resetPwdBtn")}
                      aria-label={t("admin.users.resetPwdBtn")}
                    >
                      <KeyRound className="h-4 w-4" />
                    </Button>
                  )}
                  {canDelete(u) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(u.id)}
                      disabled={deletingId === u.id}
                      aria-label={t("admin.users.deleteLabel")}
                    >
                      {deletingId === u.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4 text-destructive" />
                      )}
                    </Button>
                  )}
                </>
              )}
            />
          </CardContent>
        </Card>
      )}

      {/* 批量操作浮栏 */}
      {selection.someSelected && (
        <BatchBar
          countLabel={t("admin.users.batchSelected", { count: selection.selected.size })}
          loading={batching}
          actions={[
            { key: "enable", label: t("admin.users.batchEnable"), icon: Power, onClick: () => handleBatch(true) },
            { key: "disable", label: t("admin.users.batchDisable"), icon: PowerOff, variant: "destructive", onClick: () => setPendingDisableIds([...selection.selected]) },
          ]}
          cancelLabel={t("admin.users.cancel")}
          onCancel={selection.clear}
        />
      )}

      {/* 新建账号弹窗 */}
      <UserCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => load(filters)}
      />

      {/* 重置密码弹窗 */}
      <ResetPasswordDialog user={resetTarget} onOpenChange={(o) => !o && setResetTarget(null)} />

      {/* 权限矩阵弹窗 */}
      <PermissionMatrixDialog
        user={permTarget}
        onOpenChange={(o) => !o && setPermTarget(null)}
        onSaved={() => load(filters)}
      />

      {/* 编辑账号（HIG 分组表单，移动端自动变为底部抽屉） */}
      <Dialog open={!!editTarget} onOpenChange={(o) => !o && cancelEdit()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t("admin.users.editBtn")}
              {editTarget ? ` · ${editTarget.username}` : ""}
            </DialogTitle>
          </DialogHeader>
          {editTarget && (
            <SettingsSection>
              <TextFieldRow
                id="edit-username"
                label={t("admin.users.colDisplayName")}
                value={editForm.username ?? ""}
                onChange={(v) => setEditForm({ ...editForm, username: v })}
              />
              <TextFieldRow
                id="edit-realname"
                label={t("admin.users.colRealName")}
                value={editForm.real_name ?? ""}
                onChange={(v) => setEditForm({ ...editForm, real_name: v })}
              />
              <TextFieldRow
                id="edit-student"
                label={t("admin.users.colStudentId")}
                value={editForm.student_id ?? ""}
                onChange={(v) => setEditForm({ ...editForm, student_id: v })}
              />
              <TextFieldRow
                id="edit-phone"
                label={t("admin.users.colPhone")}
                value={editForm.phone ?? ""}
                onChange={(v) => setEditForm({ ...editForm, phone: v })}
              />
              {isSuperAdmin && (
                <>
                  <SettingsRow
                    label={t("admin.users.colRole")}
                    control={
                      <SelectControl
                        ariaLabel={t("admin.users.colRole")}
                        value={editForm.role ?? "member"}
                        onChange={(v) =>
                          setEditForm({ ...editForm, role: v as AdminRole })
                        }
                        options={(["super_admin", "admin", "editor", "member"] as AdminRole[]).map(
                          (r) => ({ value: r, label: t(`admin.users.roles.${r}`) })
                        )}
                      />
                    }
                  />
                  <SettingsRow
                    label={t("admin.users.customRole")}
                    control={
                      <SelectControl
                        ariaLabel={t("admin.users.customRole")}
                        value={String(editForm.custom_role_id ?? 0)}
                        onChange={(v) =>
                          setEditForm({ ...editForm, custom_role_id: Number(v) })
                        }
                        options={[
                          { value: "0", label: t("admin.users.customRoleNone") },
                          ...customRoles.map((c) => ({ value: String(c.id), label: c.name })),
                        ]}
                      />
                    }
                  />
                </>
              )}
              <SettingsRow
                label={t("admin.users.colStatus")}
                control={
                  <Switch
                    checked={!!editForm.is_active}
                    onChange={(next) => setEditForm({ ...editForm, is_active: next })}
                    label={t("admin.users.colStatus")}
                  />
                }
              />
            </SettingsSection>
          )}
          {error && (
            <p className="rounded-lg bg-destructive/10 px-3 py-2 text-[13px] text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={cancelEdit} disabled={saving}>
              {t("admin.users.cancel")}
            </Button>
            <Button
              className="min-w-[88px]"
              onClick={() => editTarget && handleSaveEdit(editTarget.id)}
              disabled={saving}
            >
              {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {t("common.save")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* 删除账号：Break-Glass 应急账号需逐字输入用户名 */}
      <DangerConfirm
        open={delTarget !== null}
        onOpenChange={(o) => {
          if (!o) setDelTarget(null);
        }}
        title={t("admin.users.deleteConfirm")}
        description={
          isBreakGlass ? t("admin.users.breakGlassHint") : undefined
        }
        phrase={delTarget?.name ?? ""}
        confirmLabel={t("admin.users.deleteLabel")}
        onConfirm={runDelete}
        busy={deletingId !== null}
      />

      {/* 批量停用确认 */}
      <ConfirmDialog
        open={pendingDisableIds !== null}
        onOpenChange={(o) => {
          if (!o) setPendingDisableIds(null);
        }}
        title={t("admin.users.batchDisableConfirm", {
          count: pendingDisableIds?.length ?? 0,
        })}
        tone="danger"
        confirmLabel={t("admin.users.batchDisable")}
        onConfirm={() => {
          if (pendingDisableIds) void handleBatch(false, pendingDisableIds);
        }}
        busy={batching}
      />
    </div>
  );
}

