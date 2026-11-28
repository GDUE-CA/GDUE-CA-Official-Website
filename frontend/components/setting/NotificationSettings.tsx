"use client";

/**
 * NotificationSettings —— 通知设置（HIG 版，操作逻辑对齐 /admin）
 *
 * 三分类：
 * 1. 内容互动（点赞/评论/回复）—— 可自由开关
 * 2. 业务协作（任务分配/任务变更/站内公告）—— 可自由开关
 * 3. 账号安全（异地登录/凭据变更）—— 锁死置灰，恒为开启，后端同样强制
 *
 * 操作逻辑：改动即保存（PUT /api/account/notifications），乐观更新 + 失败回滚；
 * 保存成功仅在页头短暂显示「已保存」；单行保存中该开关禁用，避免并发覆盖。
 */
import { useEffect, useState } from "react";
import Bell from "@/assets/icons/status/bell.svg";
import Heart from "@/assets/icons/status/heart.svg";
import MessageSquare from "@/assets/icons/status/message-square.svg";
import Reply from "@/assets/icons/action/reply.svg";
import ClipboardList from "@/assets/icons/action/clipboard-list.svg";
import RefreshCw from "@/assets/icons/action/refresh-cw.svg";
import Megaphone from "@/assets/icons/status/megaphone.svg";
import ShieldAlert from "@/assets/icons/status/shield-alert.svg";
import Loader2 from "@/assets/icons/status/loader-2.svg";
import Smartphone from "@/assets/icons/status/smartphone.svg";
import { useI18n } from "@/i18n/provider";
import {
  Notice,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  Switch,
} from "@/components/ui/hig";
import { SavedIndicator, useSavedFlash } from "@/components/setting/SavedIndicator";
import {
  fetchNotificationPreference,
  updateNotificationPreference,
} from "@/lib/api/account";
import type { NotificationPreference, NotificationPreferenceUpdate } from "@/types/api";

type ToggleKey =
  | "content_liked"
  | "content_commented"
  | "content_replied"
  | "biz_task_assigned"
  | "biz_task_changed"
  | "biz_announcement";

interface RowDef {
  key: ToggleKey;
  icon: typeof Bell;
  label: string;
}

const CONTENT_ROWS: RowDef[] = [
  { key: "content_liked", icon: Heart, label: "setting.notify.liked" },
  { key: "content_commented", icon: MessageSquare, label: "setting.notify.commented" },
  { key: "content_replied", icon: Reply, label: "setting.notify.replied" },
];

const BIZ_ROWS: RowDef[] = [
  { key: "biz_task_assigned", icon: ClipboardList, label: "setting.notify.taskAssigned" },
  { key: "biz_task_changed", icon: RefreshCw, label: "setting.notify.taskChanged" },
  { key: "biz_announcement", icon: Megaphone, label: "setting.notify.announcement" },
];

export function NotificationSettings() {
  const { t } = useI18n();
  const { saved, flash } = useSavedFlash();
  const [prefs, setPrefs] = useState<NotificationPreference | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        setPrefs(await fetchNotificationPreference());
      } catch (err) {
        setError(err instanceof Error ? err.message : t("common.loadFailed"));
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggle(row: ToggleKey) {
    if (!prefs || savingKey) return;
    const prev = prefs;
    const nextValue = !prefs[row];
    setPrefs({ ...prev, [row]: nextValue });
    setSavingKey(row);
    setError(null);
    try {
      const payload: NotificationPreferenceUpdate = { [row]: nextValue };
      const fresh = await updateNotificationPreference(payload);
      setPrefs(fresh);
      flash();
    } catch (err) {
      setPrefs(prev);
      setError(err instanceof Error ? err.message : t("common.saveFailed"));
    } finally {
      setSavingKey(null);
    }
  }

  function goSystemSettings() {
    // 浏览器/操作系统没有统一的通知设置 URL；尝试打开浏览器站点设置（各浏览器支持不一）
    try {
      window.open("chrome://settings/content/notifications", "_blank", "noopener,noreferrer");
    } catch {
      /* 不支持时忽略 */
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!prefs) {
    return <Notice tone="warning">{error ?? t("common.loadFailed")}</Notice>;
  }

  function ToggleRow({ row }: { row: RowDef }) {
    const Icon = row.icon;
    return (
      <SettingsRow
        label={
          <span className="inline-flex items-center gap-2">
            <Icon className="h-4 w-4 text-muted-foreground" />
            {t(row.label)}
          </span>
        }
        control={
          <Switch
            checked={prefs?.[row.key] ?? false}
            disabled={savingKey !== null}
            onChange={() => void toggle(row.key)}
            label={t(row.label)}
          />
        }
      />
    );
  }

  return (
    <SettingsPage
      title={t("setting.tabs.notifications")}
      actions={<SavedIndicator show={saved} />}
    >
      {error && <Notice tone="warning">{error}</Notice>}

      <SettingsSection title={t("setting.notify.groupContent")}>
        {CONTENT_ROWS.map((row) => (
          <ToggleRow key={row.key} row={row} />
        ))}
      </SettingsSection>

      <SettingsSection title={t("setting.notify.groupBiz")}>
        {BIZ_ROWS.map((row) => (
          <ToggleRow key={row.key} row={row} />
        ))}
      </SettingsSection>

      <SettingsSection
        title={t("setting.notify.groupSecurity")}
        footer={t("setting.notify.securityLockedHint")}
      >
        <SettingsRow
          label={
            <span className="inline-flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-muted-foreground" />
              {t("setting.notify.newDevice")}
            </span>
          }
          control={<Switch checked disabled onChange={() => undefined} label={t("setting.notify.newDevice")} />}
        />
        <SettingsRow
          label={
            <span className="inline-flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-muted-foreground" />
              {t("setting.notify.credentialChange")}
            </span>
          }
          control={
            <Switch checked disabled onChange={() => undefined} label={t("setting.notify.credentialChange")} />
          }
        />
      </SettingsSection>

      {/* 移动端：跳转系统/浏览器通知权限（桌面端不显示，与既有行为一致） */}
      <SettingsSection
        title={t("setting.notify.systemTitle")}
        footer={t("setting.notify.systemHint")}
        className="md:hidden"
      >
        <SettingsRow
          label={t("setting.notify.systemTitle")}
          onClick={goSystemSettings}
          chevron
          control={<Smartphone className="h-4 w-4 text-muted-foreground" />}
        />
      </SettingsSection>
    </SettingsPage>
  );
}
