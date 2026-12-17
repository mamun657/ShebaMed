"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellRing, CalendarClock, Check, CheckCheck, Settings, Trash2, X } from "lucide-react";
import { api } from "@/lib/client-api";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import type { NotificationFeed, ReminderNotificationView } from "@/lib/medadhere";
import { formatDateTime } from "./medadhere-format";
import { queueMedAdhereOperation } from "@/lib/medadhere-offline";

export const notificationsChangedEvent = "medadhere-notifications-changed";

export function announceNotificationsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(notificationsChangedEvent));
}

function relativeTime(value: string, locale: "en" | "bn", now: number) {
  const minutes = Math.round((now - new Date(value).getTime()) / 60000);
  if (minutes < 1) return translate("Just now", locale);
  if (minutes < 60) return translateTemplate("{count} min ago", { count: minutes }, locale);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return translateTemplate("{count} h ago", { count: hours }, locale);
  return formatDateTime(value, Intl.DateTimeFormat().resolvedOptions().timeZone, locale);
}

const doseStatusLabels: Record<string, string> = {
  PENDING: "Due",
  SNOOZED: "Snoozed",
  TAKEN: "Taken",
  SKIPPED: "Skipped",
};

export function NotificationBell() {
  const router = useRouter();
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [feed, setFeed] = useState<NotificationFeed | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = (await api("medadhere/notifications", "GET", undefined, signal)) as NotificationFeed;
      setFeed(data);
      setFailed(false);
      setNow(Date.now());
    } catch {
      if (!signal?.aborted) setFailed(true);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const initial = window.setTimeout(() => void load(controller.signal), 0);
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = setInterval(refresh, 30000);
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === notificationsChangedEvent) void load();
      if (event.data?.type === "medadhere-navigate" && typeof event.data.url === "string" && event.data.url.startsWith("/"))
        router.push(event.data.url);
    };
    const onChanged = () => void load();
    window.addEventListener(notificationsChangedEvent, onChanged);
    document.addEventListener("visibilitychange", refresh);
    if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      controller.abort();
      window.clearTimeout(initial);
      clearInterval(timer);
      window.removeEventListener(notificationsChangedEvent, onChanged);
      document.removeEventListener("visibilitychange", refresh);
      if ("serviceWorker" in navigator) navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, [load, router]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    panelRef.current?.focus();
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function act(key: string, task: () => Promise<unknown>, message: string) {
    setBusy(key);
    try {
      await task();
      setStatus(translate(message, locale));
      await load();
      window.dispatchEvent(new Event("medadhere-data-changed"));
    } catch (error) {
      setStatus(error instanceof Error ? translate(error.message, locale) : translate("Something went wrong. Try again.", locale));
    } finally {
      setBusy(null);
    }
  }

  async function openNotification(notification: ReminderNotificationView) {
    setOpen(false);
    if (!notification.readAt) {
      setFeed((current) =>
        current
          ? {
              unreadCount: Math.max(0, current.unreadCount - 1),
              notifications: current.notifications.map((item) =>
                item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item,
              ),
            }
          : current,
      );
      if (!navigator.onLine)
        void queueMedAdhereOperation({ type: "NOTIFICATION_READ", ids: [notification.id] });
      else
        void api("medadhere/notifications/read", "POST", { ids: [notification.id] }).catch(() => undefined);
    }
    router.push(notification.url);
  }

  const notifications = feed?.notifications ?? [];
  const unread = feed?.unreadCount ?? 0;
  const hasRead = notifications.some((item) => item.readAt);
  const badge = unread > 99 ? "99+" : String(unread);

  return (
    <Localize>
      <div className="notif-root">
        <button
          ref={buttonRef}
          type="button"
          className="notif-bell"
          aria-label={unread ? translateTemplate("Notifications, {count} unread", { count: unread }, locale) : translate("Notifications", locale)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="notification-center"
          onClick={() => {
            setOpen((value) => !value);
            if (!open) void load();
          }}
        >
          {unread ? <BellRing size={20} aria-hidden="true" /> : <Bell size={20} aria-hidden="true" />}
          {unread > 0 && (
            <span className="notif-badge" aria-hidden="true">
              {badge}
            </span>
          )}
        </button>
        {open && (
          <div
            ref={panelRef}
            id="notification-center"
            className="notif-panel"
            role="dialog"
            aria-modal="false"
            aria-labelledby="notification-center-title"
            tabIndex={-1}
          >
            <div className="notif-head">
              <div>
                <h2 id="notification-center-title">Notifications</h2>
                <p>{unread ? translateTemplate("{count} unread", { count: unread }, locale) : translate("You are all caught up", locale)}</p>
              </div>
              <button type="button" className="notif-icon-button" aria-label={translate("Close notifications", locale)} onClick={() => setOpen(false)}>
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <p className="notif-delivery-note">
              {translate("In-app reminders only. Device push is separate and may not be delivered.", locale)}
            </p>
            <div className="notif-toolbar">
              <button
                type="button"
                disabled={!unread || busy !== null}
                onClick={() => void act("read-all", () => api("medadhere/notifications/read", "POST", {}), "All notifications marked as read.")}
              >
                <CheckCheck size={16} aria-hidden="true" /> Mark all as read
              </button>
              <button
                type="button"
                disabled={!hasRead || busy !== null}
                onClick={() => void act("clear", () => api("medadhere/notifications/clear", "POST", {}), "Read notifications cleared.")}
              >
                <Trash2 size={16} aria-hidden="true" /> Clear read
              </button>
            </div>
            <p className="sr-only" role="status" aria-live="polite">
              {status}
            </p>
            {failed && !feed ? (
              <div className="notif-empty" role="alert">
                <p>Notifications could not be loaded.</p>
                <button type="button" onClick={() => void load()}>
                  Try again
                </button>
              </div>
            ) : !feed ? (
              <div className="notif-empty" aria-busy="true">
                <p>Loading notifications…</p>
              </div>
            ) : notifications.length === 0 ? (
              <div className="notif-empty">
                <Bell size={28} aria-hidden="true" />
                <strong>No notifications yet</strong>
                <p>Medication reminders will appear here when a dose is due.</p>
              </div>
            ) : (
              <ul className="notif-list">
                {notifications.map((notification) => (
                  <li key={notification.id} className="notif-item" data-unread={!notification.readAt}>
                    <button type="button" className="notif-main" onClick={() => void openNotification(notification)}>
                      <span className="notif-icon" aria-hidden="true">
                        <CalendarClock size={18} />
                      </span>
                      <span className="notif-text">
                        <strong>{notification.title}</strong>
                        <span className="medical-content">{translate(notification.body, locale)}</span>
                        <small>
                          {relativeTime(notification.createdAt, locale, now)}
                          {notification.doseStatus && (
                            <span className="notif-status" data-status={notification.doseStatus}>
                              {translate(doseStatusLabels[notification.doseStatus] ?? notification.doseStatus, locale)}
                            </span>
                          )}
                        </small>
                      </span>
                      {!notification.readAt && <span className="notif-dot" aria-label={translate("Unread", locale)} />}
                    </button>
                    {(notification.snoozable || !notification.readAt) && (
                      <div className="notif-actions">
                        {notification.snoozable &&
                          [10, 30, 60].map((minutes) => (
                            <button
                              key={minutes}
                              type="button"
                              disabled={busy !== null}
                              aria-label={translateTemplate("Snooze {minutes} minutes", { minutes }, locale)}
                              onClick={() =>
                                void act(
                                  `${notification.id}:${minutes}`,
                                  async () => {
                                    if (!navigator.onLine) {
                                      await queueMedAdhereOperation({ type: "DOSE_SNOOZE", doseId: notification.doseEventId!, minutes: minutes as 10 | 30 | 60 });
                                      await queueMedAdhereOperation({ type: "NOTIFICATION_READ", ids: [notification.id] });
                                      return;
                                    }
                                    await api(`medadhere/doses/${notification.doseEventId}/snooze`, "POST", { minutes }, undefined, {
                                      "Idempotency-Key": crypto.randomUUID(),
                                    });
                                    await api("medadhere/notifications/read", "POST", { ids: [notification.id] });
                                  },
                                  "Your medication reminder was snoozed successfully.",
                                )
                              }
                            >
                              {translateTemplate("{minutes} min", { minutes }, locale)}
                            </button>
                          ))}
                        {!notification.readAt && (
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() =>
                                void act(
                                  notification.id,
                                  async () => {
                                    if (!navigator.onLine)
                                      await queueMedAdhereOperation({ type: "NOTIFICATION_READ", ids: [notification.id] });
                                    else
                                      await api("medadhere/notifications/read", "POST", { ids: [notification.id] });
                                  },
                                  "Notification marked as read.",
                                )
                            }
                          >
                            <Check size={14} aria-hidden="true" /> Mark as read
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="notif-foot">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  router.push("/patient/medications?tab=today&settings=reminders");
                }}
              >
                <Settings size={16} aria-hidden="true" /> Notification settings
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  router.push("/patient/medications?tab=today");
                }}
              >
                <CalendarClock size={16} aria-hidden="true" /> Today’s medicines
              </button>
            </div>
          </div>
        )}
      </div>
    </Localize>
  );
}
