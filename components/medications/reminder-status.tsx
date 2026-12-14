"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, Send, Settings2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/demo-kit";
import { api } from "@/lib/client-api";
import { Localize, translate, useI18n } from "@/lib/i18n";
import type { ReminderPreferences, ReminderSettingsView } from "@/lib/medadhere";
import { timezoneOptions, type LoadFailure } from "./medadhere-format";
import { currentSubscription, disableDevicePush, enableDevicePush, isIos, isStandalone, pushSupported, sameKey } from "./push-client";

type PushState = "checking" | "unsupported" | "insecure" | "ios-install" | "unconfigured" | "blocked" | "off" | "on";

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
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    let active = true;
    async function check() {
      if (!window.isSecureContext) return "insecure" as const;
      if (isIos() && !isStandalone()) return "ios-install" as const;
      if (!pushSupported()) return "unsupported" as const;
      if (!settings?.channels.webPush || !settings.vapidPublicKey) return "unconfigured" as const;
      if (Notification.permission === "denied") return "blocked" as const;
      const subscription = await currentSubscription().catch(() => null);
      if (!subscription || Notification.permission !== "granted" || !sameKey(subscription, settings.vapidPublicKey))
        return "off" as const;
      return "on" as const;
    }
    check().then((state) => active && setPushState(state));
    return () => {
      active = false;
    };
  }, [settings]);

  const pushMessage: Record<PushState, string> = {
    checking: "Checking this device…",
    unsupported: "This browser does not support push notifications.",
    insecure: "Push notifications need a secure HTTPS connection.",
    "ios-install": "On iPhone and iPad, add ShebaMed to your Home Screen first, then open it from there to turn on notifications.",
    unconfigured: "Push delivery is not configured on this server yet.",
    blocked: "Notifications are blocked for this site in your browser settings.",
    off: "Reminders are off on this device.",
    on: "Reminders are on for this device",
  };
  const statusMessage = loading
    ? "Loading reminder settings…"
    : failure
      ? "Reminder settings are unavailable."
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
    await run(async () => {
      const result = (await api("medadhere/push-subscriptions/test", "POST", {})) as { sent: number };
      if (!result.sent)
        throw new Error(translate("The test notification could not be delivered. Turn push off and on again on this device.", locale));
    }, translate("Test notification sent. It should appear on your device in a few seconds.", locale), "none");
    setTesting(false);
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
            Reminders may be delayed right now.
          </div>
        )}
        {pushState === "off" && (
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
