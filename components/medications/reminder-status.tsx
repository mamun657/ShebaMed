"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, Send, Settings2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/demo-kit";
import { api } from "@/lib/client-api";
import { Localize, translate, useI18n } from "@/lib/i18n";
import type { ReminderPreferences, ReminderSettingsView } from "@/lib/medadhere";
import { timezoneOptions, type LoadFailure } from "./medadhere-format";
import {
  currentSubscription,
  devicePushDisabled,
  disableDevicePush,
  enableDevicePush,
  isIos,
  isStandalone,
  pushSupported,
  sameKey,
  serviceWorkerState,
  syncDevicePush,
} from "./push-client";

type PushState =
  | "checking"
  | "unsupported"
  | "insecure"
  | "ios-install"
  | "unconfigured"
  | "blocked"
  | "off"
  | "preference-off"
  | "not-registered"
  | "worker-inactive"
  | "server-unavailable"
  | "on";

export function ReminderStatus({
  settings,
  loading,
  failure,
  onRetry,
  run,
  settingsOpen,
  onSettingsOpen,
}: {
  settings: ReminderSettingsView | null;
  loading: boolean;
  failure: LoadFailure | null;
  onRetry: () => void;
  run: (task: () => Promise<unknown>, success: string, refresh?: "doses" | "plans" | "reminders" | "none") => Promise<boolean>;
  settingsOpen: boolean;
  onSettingsOpen: (open: boolean) => void;
}) {
  const { locale } = useI18n();
  const [edited, setEdited] = useState<ReminderPreferences | null>(null);
  const preferences = edited ?? settings?.preferences ?? null;
  const setPreferences = (next: ReminderPreferences) => setEdited(next);
  const [pushState, setPushState] = useState<PushState>("checking");
  const [diagnosticError, setDiagnosticError] = useState<string | null>(null);
  const [deviceDiagnostics, setDeviceDiagnostics] = useState<{
    permission: string;
    browserSubscription: boolean;
    serverSubscription: boolean | null;
    serviceWorkerActive: boolean;
    lastPushServiceAcceptedAt: string | null;
  }>({ permission: "unknown", browserSubscription: false, serverSubscription: null, serviceWorkerActive: false, lastPushServiceAcceptedAt: null });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let active = true;
    async function check() {
      if (!window.isSecureContext) return "insecure" as const;
      if (isIos() && !isStandalone()) return "ios-install" as const;
      if (!pushSupported()) return "unsupported" as const;
      if (!settings?.channels.webPush || !settings.vapidPublicKey) return "unconfigured" as const;
      setDeviceDiagnostics((previous) => ({ ...previous, permission: Notification.permission }));
      if (Notification.permission === "denied") return "blocked" as const;
      if (devicePushDisabled()) return "off" as const;
      if (settings.preferences.webPush && Notification.permission === "granted") await syncDevicePush(locale);
      const subscription = await currentSubscription();
      const worker = await serviceWorkerState();
      setDeviceDiagnostics((previous) => ({
        ...previous,
        browserSubscription: !!subscription,
        serviceWorkerActive: worker.active,
      }));
      if (!worker.active) return "worker-inactive" as const;
      if (!subscription || Notification.permission !== "granted" || !sameKey(subscription, settings.vapidPublicKey))
        return "off" as const;
      if (!settings.preferences.webPush) return "preference-off" as const;
      const registration = (await api("medadhere/push-subscriptions/check", "POST", { endpoint: subscription.endpoint })) as {
        registered: boolean;
        lastPushServiceAcceptedAt: string | null;
      };
      setDeviceDiagnostics((previous) => ({
        ...previous,
        serverSubscription: registration.registered,
        lastPushServiceAcceptedAt: registration.lastPushServiceAcceptedAt,
      }));
      if (!registration.registered) return "not-registered" as const;
      return "on" as const;
    }
    check()
      .then((state) => {
        if (active) {
          setDiagnosticError(null);
          setPushState(state);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setDiagnosticError(error instanceof Error ? error.message : "Push status check failed. Retry to see current device status.");
          setPushState("server-unavailable");
        }
      });
    return () => {
      active = false;
    };
  }, [locale, settings]);

  const pushMessage: Record<PushState, string> = {
    checking: "Checking this device…",
    unsupported: "This browser does not support push notifications.",
    insecure: "Push notifications need a secure HTTPS connection.",
    "ios-install": "On iPhone and iPad, add ShebaMed to your Home Screen first, then open it from there to turn on notifications.",
    unconfigured: "Push delivery is not configured on this server yet.",
    blocked: "Notifications are blocked for this site in your browser settings.",
    off: "Reminders are off on this device.",
    "preference-off": "This browser has a push subscription, but medication push reminders are turned off in your account settings.",
    "not-registered": "Chrome has a subscription, but ShebaMed has not registered this device. Turn reminders off and on again to reconnect it.",
    "worker-inactive": "ShebaMed's notification service worker is not active in this browser. Reload this page and check again.",
    "server-unavailable": "Could not verify this device's push registration with ShebaMed. Check your connection and retry.",
    on: "This browser is subscribed. Push-service acceptance does not confirm Android displayed a notification.",
  };
  const statusMessage = loading
    ? "Loading reminder settings…"
    : failure
      ? "Reminder settings are unavailable."
    : pushState === "server-unavailable" && diagnosticError
      ? diagnosticError
      : pushMessage[pushState];

  async function enable() {
    const key = settings?.vapidPublicKey;
    if (!key || !preferences) return;
    const ok = await run(async () => {
      const permission = await enableDevicePush(key, locale);
      if (permission !== "granted") {
        setPushState(permission === "denied" ? "blocked" : "off");
        throw new Error(translate("Notification permission was not granted.", locale));
      }
      await api("medadhere/reminders", "PUT", { ...preferences, webPush: true });
    }, "Push reminders are on for this device.", "reminders");
    if (ok) {
      setPushState("on");
      if (preferences) setPreferences({ ...preferences, webPush: true });
    }
  }

  async function disable() {
    const ok = await run(() => disableDevicePush(), "Push reminders are off for this device.", "none");
    if (ok) setPushState("off");
  }

  async function sendTest() {
    setTesting(true);
    try {
      await run(async () => {
        const subscription = await currentSubscription();
        if (!subscription)
          throw new Error(translate("This browser does not have a push subscription. Turn on reminders on this device first.", locale));
        const result = (await api("medadhere/push-subscriptions/test", "POST", {
          endpoint: subscription.endpoint,
        })) as {
          acceptedByPushService: number;
          providerStatus?: number;
          providerError?: string;
          acceptedAt?: string | null;
          expired?: number;
        };
        if (!result.acceptedByPushService)
          throw new Error(
            result.expired
              ? "This device's push subscription expired. Turn reminders off and on again to reconnect it."
              : result.providerStatus
              ? `The push service rejected the test request (HTTP ${result.providerStatus}).`
              : `The push request failed (${result.providerError ?? "provider error"}).`,
          );
        if (result.acceptedAt)
          setDeviceDiagnostics((previous) => ({ ...previous, lastPushServiceAcceptedAt: result.acceptedAt ?? null }));
      }, translate("Push service accepted the test request. Check Android's notification shade; delivery to the phone is not confirmed by the server.", locale), "none");
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    if (!preferences) return;
    setSaving(true);
    const ok = await run(() => api("medadhere/reminders", "PUT", preferences), "Reminder preferences saved.", "reminders");
    setSaving(false);
    if (ok) onSettingsOpen(false);
  }

  return (
    <Localize>
      <section className="panel med-reminder-status" aria-labelledby="med-reminder-status-heading">
        <div className="panel-heading">
          <div>
            <h2 id="med-reminder-status-heading">Reminders</h2>
            <p role="status">{translate(statusMessage, locale)}</p>
          </div>
        </div>
        {failure && (
          <div className="error" role="alert">
            {failure.message}{" "}
            <Button type="button" variant="outline" size="small" onClick={onRetry}>
              {translate("Try again", locale)}
            </Button>
          </div>
        )}
        {loading && !settings && <p role="status">{translate("Loading reminder settings…", locale)}</p>}
        {settings && !settings.channels.workerOnline && (
          <div className="notice" role="status">
            The ShebaMed reminder worker is offline. Push reminders may not be created or sent until it is running.
          </div>
        )}
        {settings && (
          <details className="med-push-diagnostics">
            <summary>Device notification diagnostics</summary>
            <ul>
              <li>Android/browser permission: {deviceDiagnostics.permission}</li>
              <li>Browser push subscription: {deviceDiagnostics.browserSubscription ? "present" : "missing"}</li>
              <li>Service worker active: {deviceDiagnostics.serviceWorkerActive ? "yes" : "no"}</li>
              <li>
                Server has this device:{" "}
                {deviceDiagnostics.serverSubscription === null ? "not checked" : deviceDiagnostics.serverSubscription ? "yes" : "no"}
              </li>
              <li>Account push preference: {settings.preferences.webPush ? "on" : "off"}</li>
              <li>Reminder worker: {settings.channels.workerOnline ? "online" : "offline"}</li>
              <li>Worker heartbeat: {settings.channels.workerLastSeenAt ?? "not available"}</li>
              <li>Last reminder check: {settings.channels.workerLastReminderCheckAt ?? "not available"}</li>
              {settings.channels.workerLastReminderErrorAt && (
                <li>Last reminder dispatch error: {settings.channels.workerLastReminderErrorAt} (check worker logs)</li>
              )}
              <li>
                Last push-service acceptance for this device:{" "}
                {deviceDiagnostics.lastPushServiceAcceptedAt ?? "none recorded"}
              </li>
            </ul>
          </details>
        )}
        {["off", "preference-off", "not-registered"].includes(pushState) && (
          <Button type="button" onClick={enable}>
            <Bell size={17} /> Turn on reminders on this device
          </Button>
        )}
        {pushState === "on" && (
          <div className="demo-actions">
            <Button type="button" onClick={sendTest} disabled={testing}>
              <Send size={16} /> {testing ? "Sending…" : "Send test notification"}
            </Button>
            <Button type="button" variant="ghost" size="small" onClick={disable}>
              <BellOff size={16} /> Turn off on this device
            </Button>
          </div>
        )}
        {pushState === "blocked" && (
          <p className="med-muted">To allow notifications again, open your browser’s site settings for ShebaMed and set Notifications to Allow.</p>
        )}
        <div>
          <Button type="button" variant="outline" size="small" onClick={() => onSettingsOpen(true)}>
            <Settings2 size={16} /> Reminder settings
          </Button>
        </div>
        <Modal open={settingsOpen} onClose={() => onSettingsOpen(false)} title={translate("Reminder settings", locale)}>
          {loading && !preferences ? (
            <p role="status">{translate("Loading reminder settings…", locale)}</p>
          ) : failure && !preferences ? (
            <div className="med-state-panel" role="alert">
              <p>{failure.message}</p>
              <Button type="button" onClick={onRetry}>
                {translate("Try again", locale)}
              </Button>
            </div>
          ) : preferences && (
            <form
              className="med-plan-form"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <label className="med-check med-preference">
                <input
                  type="checkbox"
                  checked={preferences.showMedicineNames}
                  onChange={(event) => setPreferences({ ...preferences, showMedicineNames: event.target.checked })}
                />
                Show medicine names in notifications
              </label>
              <p className="med-muted">
                Off by default. When off, notifications only say a dose is due, so medicine names are not shown on a locked screen.
              </p>
              <div className="med-date-grid">
                <label>
                  Remind me
                  <select
                    value={preferences.leadMinutes}
                    onChange={(event) =>
                      setPreferences({ ...preferences, leadMinutes: Number(event.target.value) as ReminderPreferences["leadMinutes"] })
                    }
                  >
                    <option value={0}>At dose time</option>
                    <option value={5}>5 minutes before</option>
                    <option value={10}>10 minutes before</option>
                    <option value={15}>15 minutes before</option>
                  </select>
                </label>
                <label>
                  Time zone
                  <select value={preferences.timezone} onChange={(event) => setPreferences({ ...preferences, timezone: event.target.value })}>
                    {timezoneOptions(preferences.timezone).map((zone) => (
                      <option key={zone} value={zone} translate="no">
                        {zone}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <section className="med-install-panel" aria-labelledby="med-install-heading">
                <h3 id="med-install-heading">
                  <Smartphone size={17} aria-hidden="true" /> Install ShebaMed on your phone
                </h3>
                <ol className="med-install-steps">
                  <li>
                    <strong>Android (Chrome)</strong>
                    <span>
                      Push notifications can work in this Chrome tab; installing ShebaMed is optional. Allow notifications for this site in
                      Chrome and allow Chrome notifications on Android. Check Android Settings → Apps → Chrome → Notifications and the lock
                      screen notification setting.
                    </span>
                  </li>
                  <li>
                    <strong>iPhone and iPad (Safari, iOS 16.4 or later)</strong>
                    <span>Tap Share, choose Add to Home Screen, then open ShebaMed from the Home Screen and turn on notifications here.</span>
                  </li>
                  <li>
                    <strong>Windows and Mac (Chrome or Edge)</strong>
                    <span>Select the install icon in the address bar. Allow notifications in your system settings if they do not appear.</span>
                  </li>
                </ol>
              </section>
              <div className="demo-actions">
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save"}
                </Button>
              </div>
            </form>
          )}
        </Modal>
      </section>
    </Localize>
  );
}
