"use client";

import { api } from "@/lib/client-api";

const deviceOffFlag = "shebamed-push-device-off";

export function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function pushSupported() {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function applicationServerKey(value: string) {
  const base64 = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index++) output[index] = raw.charCodeAt(index);
  return output;
}

export function sameKey(subscription: PushSubscription, key: string) {
  const current = subscription.options.applicationServerKey;
  if (!current) return true;
  const expected = applicationServerKey(key);
  const actual = new Uint8Array(current);
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

export async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration ? registration.pushManager.getSubscription() : null;
}

export function devicePushDisabled() {
  try {
    return window.localStorage.getItem(deviceOffFlag) === "1";
  } catch {
    return false;
  }
}

export function serviceWorkerState() {
  return registerReminderWorker().then(async (registration) => {
    await navigator.serviceWorker.ready;
    return {
    registered: true,
    active: registration?.active?.state === "activated",
    };
  });
}

export async function registerReminderWorker() {
  return navigator.serviceWorker.register("/medadhere-sw.js", { scope: "/", updateViaCache: "none" });
}

export async function enableDevicePush(vapidKey: string, locale: "en" | "bn") {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  await registerReminderWorker();
  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  if (existing && !sameKey(existing, vapidKey)) await existing.unsubscribe();
  const subscription =
    (existing && sameKey(existing, vapidKey) ? existing : null) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(vapidKey) }));
  await api("medadhere/push-subscriptions", "POST", { ...subscription.toJSON(), locale });
  try {
    window.localStorage.removeItem(deviceOffFlag);
  } catch {
    return "granted";
  }
  return "granted";
}

export async function disableDevicePush() {
  const subscription = await currentSubscription();
  if (subscription) {
    await api("medadhere/push-subscriptions", "DELETE", { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  }
  try {
    window.localStorage.setItem(deviceOffFlag, "1");
  } catch {
    return;
  }
}

export async function syncDevicePush(locale: "en" | "bn") {
  try {
    if (!window.isSecureContext || !pushSupported()) return;
    await registerReminderWorker();
    if (Notification.permission !== "granted" || devicePushDisabled()) return;
    const settings = (await api("medadhere/reminders", "GET")) as {
      vapidPublicKey: string | null;
      preferences: { webPush: boolean };
    };
    const key = settings.vapidPublicKey;
    if (!key || !settings.preferences.webPush) return;
    const registration = await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    if (existing && !sameKey(existing, key)) await existing.unsubscribe();
    const subscription =
      (existing && sameKey(existing, key) ? existing : null) ??
      (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(key) }));
    await api("medadhere/push-subscriptions", "POST", { ...subscription.toJSON(), locale });
  } catch {
    return;
  }
}
