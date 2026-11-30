"use client";

/**
 * IP 规则管理（黑白名单共用）· HIG 形态
 *
 * - 新增：分组列表内的表单行（IP/CIDR、标签、原因、到期时间、绑定账号）
 * - 列表：搜索框 + 发丝分隔行 + 状态徽章（永久 vs 临时倒计时）/ 删除
 * - type=blacklist：展示违规原因，到期前显示剩余时间
 * - type=whitelist：展示绑定账号（opt-in 自动登录）
 *
 * 业务逻辑（接口、防自锁、分页、服务端字段错误对位）与旧版完全一致，仅替换内容区控件形态。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Trash2 from "@/assets/icons/action/trash-2.svg";
import Clock from "@/assets/icons/status/clock.svg";
import UserCircle from "@/assets/icons/user/user-circle.svg";
import Search from "@/assets/icons/action/search.svg";
import { useI18n } from "@/i18n/provider";
import { notify } from "@/components/ui/notice";
import { useListQuery } from "@/components/admin/shared/useListQuery";
import { DangerConfirm } from "@/components/admin/shared/DangerConfirm";
import { Skeleton } from "@/components/ui/skeleton";
import { serverNowMs } from "@/lib/serverTime";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { createIpRule, deleteIpRule, fetchIpRules } from "@/lib/api/security";
import { fetchMe, listUsers } from "@/lib/api/auth";
import type { AdminUser, IpRule, IpRuleType } from "@/types/api";
import { useServerFieldErrors } from "@/lib/hooks/useServerFieldErrors";
import {
  SelectControl,
  SettingsRow,
  SettingsSaveBar,
  SettingsSection,
  TextAreaRow,
  TextFieldRow,
} from "@/components/ui/hig";

/** 后端请求体字段名（data-field 对位，与 1001 data.errors[].field 一致） */
type IpRuleField =
  | "rule" | "label" | "reason" | "expires_at"
  | "bound_user_id";

export function IpRulesManager({ type }: { type: IpRuleType }) {
  const { t } = useI18n();
  const isBlack = type === "blacklist";

  const [rules, setRules] = useState<IpRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 关键词 / 页码写进 URL（P0-2），刷新与分享都能还原
  const listQuery = useListQuery(["q", "page"] as const, { page: "1" });
  const q = listQuery.values.q;
  const page = Math.max(1, Number(listQuery.values.page) || 1);
  // 输入草稿：防抖 300ms 后提交到 URL
  const [qDraft, setQDraft] = useState(q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageSize = 20;

  // 创建表单
  const [rule, setRule] = useState("");
  const [label, setLabel] = useState("");
  const [reason, setReason] = useState("");
  const [expiresAt, setExpiresAt] = useState(""); // datetime-local 字符串
  const [boundUserId, setBoundUserId] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fieldErrors = useServerFieldErrors<IpRuleField>({ fallback: t("common.saveFailed") });
  const fe = fieldErrors.errors;

  const load = useCallback(
    async (query: string) => {
      setLoading(true);
      setError(null);
      try {
        const list = await fetchIpRules({ type, q: query || undefined });
        setRules(list);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Load failed");
      } finally {
        setLoading(false);
      }
    },
    [type]
  );

  // 初始化：加载用户列表（白名单绑定用） + 当前账号权限
  useEffect(() => {
    fetchMe()
      .then((me) => setCanManage(me.role === "super_admin"))
      .catch(() => {});
    if (!isBlack) {
      listUsers()
        .then((list) => setUsers(list))
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 关键词变化（来自 URL）时重新拉取，并回到第一页
  useEffect(() => {
    void load(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, load]);

  /** 搜索输入：即时反馈草稿，防抖 300ms 后写 URL */
  function handleSearch(value: string) {
    setQDraft(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(
      () => listQuery.setMany({ q: value, page: "" }),
      300
    );
  }

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  async function handleCreate() {
    setFormError(null);
    fieldErrors.clear();
    if (!rule.trim()) {
      setFormError(t("admin.security.errRuleRequired"));
      return;
    }
    setCreating(true);
    try {
      await createIpRule({
        type,
        rule: rule.trim(),
        label: label.trim() || undefined,
        reason: reason.trim() || undefined,
        expires_at: expiresAt ? new Date(expiresAt).toISOString() : undefined,
        bound_user_id:
          !isBlack && boundUserId ? Number(boundUserId) : undefined,
      });
      setRule("");
      setLabel("");
      setReason("");
      setExpiresAt("");
      setBoundUserId("");
      await load(q);
    } catch (e) {
      setFormError(fieldErrors.capture(e));
    } finally {
      setCreating(false);
    }
  }

  /** P2：删除规则改为输入规则内容确认 */
  const [delTarget, setDelTarget] = useState<{ id: number; rule: string } | null>(null);

  function handleDelete(id: number, rule: string) {
    setDelTarget({ id, rule });
  }

  async function runDelete() {
    if (!delTarget) return;
    try {
      await deleteIpRule(delTarget.id);
      setDelTarget(null);
      await load(q);
    } catch (e) {
      notify({
        kind: "error",
        message: t("common.error"),
        description: e instanceof Error ? e.message : undefined,
      });
    }
  }

  // 倒计时刷新（每秒触发重渲染，由 expireBadge 计算剩余时间）
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // 分页
  const total = rules.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pagedRules = rules.slice((page - 1) * pageSize, page * pageSize);

  const boundUserOptions = [
    { value: "", label: t("admin.security.boundUserNone") },
    ...users.map((u) => ({ value: String(u.id), label: `${u.username} (${u.real_name})` })),
  ];

  return (
    <div className="space-y-6">
      {/* 新增规则 */}
      {canManage && (
        <SettingsSection
          title={isBlack ? t("admin.security.addBlacklist") : t("admin.security.addWhitelist")}
        >
          <TextFieldRow
            id="rule"
            label={t("admin.security.colRule")}
            value={rule}
            onChange={setRule}
            placeholder={t("admin.security.rulePlaceholder")}
            field="rule"
            error={fe.rule}
          />
          <TextFieldRow
            id="label"
            label={t("admin.security.colLabel")}
            value={label}
            onChange={setLabel}
            placeholder={t("admin.security.labelPlaceholder")}
            field="label"
            error={fe.label}
          />
          <TextAreaRow
            id="reason"
            label={isBlack ? t("admin.security.colReason") : t("admin.security.colTrustReason")}
            value={reason}
            onChange={setReason}
            rows={2}
            placeholder={
              isBlack
                ? t("admin.security.reasonPlaceholder")
                : t("admin.security.trustReasonPlaceholder")
            }
            field="reason"
            error={fe.reason}
          />
          <TextFieldRow
            id="expiresAt"
            type="datetime-local"
            label={t("admin.security.colExpiresAt")}
            description={t("admin.security.expiresHint")}
            value={expiresAt}
            onChange={setExpiresAt}
            field="expires_at"
            error={fe.expires_at}
          />
          {!isBlack && (
            <SettingsRow
              label={t("admin.security.colBoundUser")}
              description={t("admin.security.boundUserHint")}
              control={
                <SelectControl
                  value={boundUserId}
                  onChange={setBoundUserId}
                  options={boundUserOptions}
                  ariaLabel={t("admin.security.colBoundUser")}
                />
              }
            />
          )}
          <SettingsSaveBar
            saving={creating}
            error={formError ?? fe.bound_user_id}
            onSave={handleCreate}
            saveLabel={t("admin.security.addBtn")}
            note={t("admin.security.expiresHint")}
          />
        </SettingsSection>
      )}

      {/* 规则列表 */}
      <SettingsSection
        title={isBlack ? t("admin.security.blacklistList") : t("admin.security.whitelistList")}
      >
        <div className="flex items-center gap-2 border-b border-border/45 px-3 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            value={qDraft}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder={t("admin.security.searchPlaceholder")}
            className="h-8 w-full rounded-lg bg-transparent px-1 text-[14px] text-foreground outline-none placeholder:text-muted-foreground/70"
          />
        </div>

        {loading ? (
          <div className="divide-y divide-border/45" aria-hidden="true">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="h-3.5 w-[26%]" />
                <Skeleton className="h-3 flex-1" />
                <Skeleton className="h-3 w-[16%]" />
              </div>
            ))}
          </div>
        ) : error ? (
          <p className="py-8 text-center text-[13px] text-destructive">{error}</p>
        ) : pagedRules.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-muted-foreground">
            {t("admin.security.empty")}
          </p>
        ) : (
          pagedRules.map((r) => (
            <RuleRow
              key={r.id}
              rule={r}
              canManage={canManage}
              users={users}
              onDelete={() => handleDelete(r.id, r.rule)}
              t={t}
            />
          ))
        )}

        {/* 分页 */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-border/45 px-4 py-3">
            <span className="text-[13px] text-muted-foreground">
              {t("admin.security.pageInfo")
                .replace("{page}", String(page))
                .replace("{total}", String(totalPages))}
            </span>
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => listQuery.setValue("page", String(Math.max(1, page - 1)))}
              >
                {t("admin.security.prev")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => listQuery.setValue("page", String(Math.min(totalPages, page + 1)))}
              >
                {t("admin.security.next")}
              </Button>
            </div>
          </div>
        )}
      </SettingsSection>

      {/* P2：删除规则需输入规则内容确认 */}
      <DangerConfirm
        open={delTarget !== null}
        onOpenChange={(o) => {
          if (!o) setDelTarget(null);
        }}
        title={t("admin.security.deleteConfirm")}
        description={t("admin.security.deleteConfirm")}
        phrase={delTarget?.rule ?? ""}
        onConfirm={runDelete}
      />
    </div>
  );
}

function RuleRow({
  rule,
  canManage,
  users,
  onDelete,
  t,
}: {
  rule: IpRule;
  canManage: boolean;
  users: AdminUser[];
  onDelete: () => void;
  t: (k: string) => string;
}) {
  // V0.6.0 Issue10：过期判断/剩余时间以服务器基准时间为「现在」（防客户端时钟偏差）
  const now = serverNowMs();
  const exp = rule.expires_at ? new Date(rule.expires_at).getTime() : null;
  const expired = exp !== null && now >= exp;
  const remainSec = exp !== null ? Math.max(0, Math.floor((exp - now) / 1000)) : null;

  const boundUser = rule.bound_user_id
    ? users.find((u) => u.id === rule.bound_user_id)
    : null;

  return (
    <div className="flex items-start gap-3 px-4 py-3 [&:not(:first-child)]:border-t [&:not(:first-child)]:border-border/45">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[14px] font-semibold text-foreground">{rule.rule}</span>
          {rule.label && (
            <Badge variant="outline" className="text-[11px]">
              {rule.label}
            </Badge>
          )}
          {expired ? (
            <Badge variant="secondary" className="text-[11px]">
              {t("admin.security.statusExpired")}
            </Badge>
          ) : rule.expires_at ? (
            <Badge variant="secondary" className="flex items-center gap-1 text-[11px]">
              <Clock className="h-3 w-3" />
              {remainSec !== null && remainSec > 0
                ? fmtRemain(remainSec)
                : t("admin.security.statusPermanent")}
            </Badge>
          ) : (
            <Badge variant="secondary" className="text-[11px]">
              {t("admin.security.statusPermanent")}
            </Badge>
          )}
        </div>
        {(rule.reason || boundUser) && (
          <div className="space-y-0.5 text-[13px] leading-relaxed text-muted-foreground">
            {rule.reason && <div>{rule.reason}</div>}
            {boundUser && (
              <div className="flex items-center gap-1">
                <UserCircle className="h-3 w-3" />
                {t("admin.security.boundTo")}: {boundUser.username}
              </div>
            )}
          </div>
        )}
      </div>
      {canManage && (
        <Button
          size="icon"
          variant="ghost"
          onClick={onDelete}
          aria-label={t("admin.security.deleteBtn")}
          className="shrink-0"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

function fmtRemain(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(s)}`;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}
