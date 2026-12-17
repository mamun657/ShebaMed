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
  if (!current) return false;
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

async function subscribeDevice(registration: ServiceWorkerRegistration, vapidKey: string, locale: "en" | "bn") {
  const existing = await registration.pushManager.getSubscription();
  const oldEndpoint = existing && !sameKey(existing, vapidKey) ? existing.endpoint : null;
  if (existing && oldEndpoint && !(await existing.unsubscribe()))
    throw new Error("The browser could not replace its outdated push subscription.");
  const subscription =
    (existing && sameKey(existing, vapidKey) ? existing : null) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(vapidKey) }));
  await api("medadhere/push-subscriptions", "POST", { ...subscription.toJSON(), locale });
  if (oldEndpoint && oldEndpoint !== subscription.endpoint)
    await api("medadhere/push-subscriptions", "DELETE", { endpoint: oldEndpoint });
}

export async function enableDevicePush(vapidKey: string, locale: "en" | "bn") {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  const registered = await registerReminderWorker();
  const registration = await navigator.serviceWorker.ready;
  if (!registered.active || !registration.active) throw new Error("ShebaMed's notification service worker did not activate. Reload the page and try again.");
  await subscribeDevice(registration, vapidKey, locale);
  try {
    window.localStorage.removeItem(deviceOffFlag);
  } catch (error) {
    throw new Error("This device could not save its push preference.", { cause: error });
  }
  return "granted";
}

export async function disableDevicePush() {
  const subscription = await currentSubscription();
  if (subscription) {
    await api("medadhere/push-subscriptions", "DELETE", { endpoint: subscription.endpoint });
    const removed = await subscription.unsubscribe();
    if (!removed) throw new Error("The browser could not remove this device's push subscription.");
  }
  try {
    window.localStorage.setItem(deviceOffFlag, "1");
  } catch (error) {
    throw new Error("This device could not save its push preference.", { cause: error });
  }
}

export async function syncDevicePush(locale: "en" | "bn") {
  if (!window.isSecureContext || !pushSupported() || Notification.permission !== "granted" || devicePushDisabled()) return;
  const settings = (await api("medadhere/reminders", "GET")) as {
    vapidPublicKey: string | null;
    preferences: { webPush: boolean };
  };
  if (!settings.vapidPublicKey || !settings.preferences.webPush) return;
  const registration = await registerReminderWorker();
  await navigator.serviceWorker.ready;
  if (!registration.active) throw new Error("ShebaMed's notification service worker did not activate. Reload the page and try again.");
  await subscribeDevice(registration, settings.vapidPublicKey, locale);
}
