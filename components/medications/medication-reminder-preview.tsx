"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, Send, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/demo-kit";
import { api } from "@/lib/client-api";
import { Localize, translate, translateTemplate, useI18n } from "@/lib/i18n";
import type { ReminderPreferences, ReminderSettingsView } from "@/lib/medadhere";
import { timezoneOptions } from "./medadhere-format";

type PushState = "checking" | "unsupported" | "insecure" | "ios-install" | "unconfigured" | "blocked" | "off" | "on";

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function applicationServerKey(value: string) {
  const base64 = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index++) output[index] = raw.charCodeAt(index);
  return output;
}

function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration ? registration.pushManager.getSubscription() : null;
}

function sameKey(subscription: PushSubscription, key: string) {
  const current = subscription.options.applicationServerKey;
  if (!current) return true;
  const expected = applicationServerKey(key);
  const actual = new Uint8Array(current);
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

export function ReminderSettings({
  settings,
  run,
}: {
  settings: ReminderSettingsView;
  run: (task: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  const { locale } = useI18n();
  const [preferences, setPreferences] = useState<ReminderPreferences>(settings.preferences);
  const [pushState, setPushState] = useState<PushState>("checking");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let active = true;
    async function check() {
      if (!window.isSecureContext) return "insecure" as const;
      if (isIos() && !isStandalone()) return "ios-install" as const;
      if (!pushSupported()) return "unsupported" as const;
      if (!settings.channels.webPush || !settings.vapidPublicKey) return "unconfigured" as const;
      if (Notification.permission === "denied") return "blocked" as const;
      const subscription = await currentSubscription().catch(() => null);
      if (!subscription || Notification.permission !== "granted") return "off" as const;
      if (!sameKey(subscription, settings.vapidPublicKey)) {
        await subscription.unsubscribe().catch(() => false);
        return "off" as const;
      }
      await api("medadhere/push-subscriptions", "POST", subscription.toJSON()).catch(() => undefined);
      return "on" as const;
    }
    check().then((state) => active && setPushState(state));
    return () => {
      active = false;
    };
  }, [settings.channels.webPush, settings.vapidPublicKey]);

  async function save() {
    setSaving(true);
    await run(() => api("medadhere/reminders", "PUT", preferences), "Reminder preferences saved.");
    setSaving(false);
  }

  async function enablePush() {
    const key = settings.vapidPublicKey;
    if (!key) return;
    const ok = await run(async () => {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushState(permission === "denied" ? "blocked" : "off");
        throw new Error(translate("Notification permission was not granted.", locale));
      }
      const registration = await navigator.serviceWorker.register("/medadhere-sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();
      if (existing && !sameKey(existing, key)) await existing.unsubscribe();
      const subscription =
        (existing && sameKey(existing, key) ? existing : null) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(key) }));
      await api("medadhere/push-subscriptions", "POST", subscription.toJSON());
      await api("medadhere/reminders", "PUT", { ...preferences, webPush: true });
    }, "Push reminders are on for this device.");
    if (ok) {
      setPushState("on");
      setPreferences((current) => ({ ...current, webPush: true }));
    }
  }

  async function disablePush() {
    const ok = await run(async () => {
      const subscription = await currentSubscription();
      if (subscription) {
        await api("medadhere/push-subscriptions", "DELETE", { endpoint: subscription.endpoint });
        await subscription.unsubscribe();
      }
    }, "Push reminders are off for this device.");
    if (ok) setPushState("off");
  }

  async function sendTest() {
    setTesting(true);
    await run(async () => {
      const result = (await api("medadhere/push-subscriptions/test", "POST", {})) as { sent: number; devices: number };
      if (!result.sent) throw new Error(translate("The test notification could not be delivered. Turn push off and on again on this device.", locale));
    }, translate("Test notification sent. It should appear on your device in a few seconds.", locale));
    setTesting(false);
  }

  const pushMessage: Record<PushState, string> = {
    checking: "Checking this device…",
    unsupported: "This browser does not support push notifications.",
    insecure: "Push notifications need a secure HTTPS connection.",
    "ios-install": "On iPhone and iPad, add ShebaMed to your Home Screen first, then open it from there to turn on notifications.",
    unconfigured: "Push delivery is not configured on this server yet.",
    blocked: "Notifications are blocked for this site in your browser settings.",
    off: "Push reminders are off on this device.",
    on: "Push reminders are on for this device.",
  };

  return (
    <Localize>
      <section className="med-reminder-grid">
        <article className="panel">
          <div className="panel-heading">
            <div>
              <h2>Reminder delivery</h2>
              <p>Choose how MedAdhere reminds you about scheduled doses.</p>
            </div>
          </div>
          {!settings.channels.workerOnline && (
            <div className="notice" role="status">
              Reminder delivery is currently unavailable. Your schedule is saved, but reminders may be delayed until the reminder service is running.
            </div>
          )}
          <ul className="med-channel-list">
            <li>
              <span>In-app reminders</span>
              <StatusBadge status={settings.channels.inApp ? "Available" : "Unavailable"} />
            </li>
            <li>
              <span>Device push notifications</span>
              <StatusBadge status={settings.channels.webPush ? "Available" : "Not configured"} />
            </li>
            <li>
              <span>Devices with push turned on</span>
              <strong>{translateTemplate("{count} devices", { count: settings.subscriptions.length }, locale)}</strong>
            </li>
          </ul>
          <div className="med-push-device">
            <p role="status">{pushMessage[pushState]}</p>
            {pushState === "off" && (
              <Button type="button" variant="outline" onClick={enablePush}>
                <Bell size={16} /> Turn on push for this device
              </Button>
            )}
            {pushState === "on" && (
              <div className="demo-actions">
                <Button type="button" onClick={sendTest} disabled={testing}>
                  <Send size={16} /> {testing ? "Sending…" : "Send test notification"}
                </Button>
                <Button type="button" variant="outline" onClick={disablePush}>
                  <BellOff size={16} /> Turn off push for this device
                </Button>
              </div>
            )}
            {pushState === "blocked" && (
              <p className="med-muted">To allow notifications again, open your browser’s site settings for ShebaMed and set Notifications to Allow.</p>
            )}
          </div>
        </article>
        <article className="panel med-install-panel">
          <div className="panel-heading">
            <div>
              <h2>Install ShebaMed on your phone</h2>
              <p>Installing ShebaMed lets reminders arrive like app notifications, even when the browser is closed.</p>
            </div>
            <Smartphone size={22} aria-hidden="true" />
          </div>
          <ol className="med-install-steps">
            <li>
              <strong>Android (Chrome)</strong>
              <span>Open the browser menu and choose Install app or Add to Home screen.</span>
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
        </article>
        <article className="panel">
          <div className="panel-heading">
            <div>
              <h2>Reminder preferences</h2>
              <p>Preferences are saved to your account and apply on every device.</p>
            </div>
          </div>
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
                checked={preferences.inApp}
                onChange={(event) => setPreferences({ ...preferences, inApp: event.target.checked })}
              />
              Show in-app reminders
            </label>
            <label className="med-check med-preference">
              <input
                type="checkbox"
                checked={preferences.webPush}
                disabled={!settings.channels.webPush}
                onChange={(event) => setPreferences({ ...preferences, webPush: event.target.checked })}
              />
              Send browser push reminders
            </label>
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
                Default snooze
                <select
                  value={preferences.defaultSnoozeMinutes}
                  onChange={(event) =>
                    setPreferences({
                      ...preferences,
                      defaultSnoozeMinutes: Number(event.target.value) as ReminderPreferences["defaultSnoozeMinutes"],
                    })
                  }
                >
                  <option value={10}>10 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={60}>60 minutes</option>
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
            <div className="demo-actions">
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save preferences"}
              </Button>
            </div>
          </form>
        </article>
      </section>
    </Localize>
  );
}
