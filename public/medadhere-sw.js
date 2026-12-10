const fallbackUrl = "/patient/medications?tab=schedule";
const idPattern = /^[a-f0-9]{24}$/;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function safeUrl(value) {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : fallbackUrl;
}

function safeId(value) {
  return typeof value === "string" && idPattern.test(value) ? value : null;
}

function snoozeMinutes(value) {
  return value === 30 || value === 60 ? value : 10;
}

async function broadcast(message) {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) client.postMessage(message);
}

async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.ok;
}

async function markRead(notificationId) {
  if (!notificationId) return;
  try {
    await post("/api/medadhere/notifications/read", { ids: [notificationId] });
  } catch {
    return;
  }
}

async function openUrl(url) {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) {
    if (new URL(client.url).origin === self.location.origin && "focus" in client) {
      const focused = await client.focus();
      if ("navigate" in focused) {
        try {
          return await focused.navigate(url);
        } catch {
          focused.postMessage({ type: "medadhere-navigate", url });
          return focused;
        }
      }
      return focused;
    }
  }
  return self.clients.openWindow(url);
}

async function snooze(data) {
  const minutes = snoozeMinutes(data.snoozeMinutes);
  let ok = false;
  try {
    ok = await post(`/api/medadhere/doses/${data.doseId}/snooze`, { minutes });
  } catch {
    ok = false;
  }
  if (ok) await markRead(data.notificationId);
  await broadcast({ type: "medadhere-notifications-changed" });
  await self.registration.showNotification(
    ok ? "Your medication reminder was snoozed successfully." : "ShebaMed could not snooze this reminder",
    {
      body: ok ? `We will remind you again in ${minutes} minutes.` : "Open ShebaMed to review this dose.",
      tag: `snooze-${data.doseId}`,
      icon: "/pwa-icon/192",
      badge: "/pwa-icon/badge",
      data: { url: data.url, notificationId: null, doseId: null, snoozable: false },
    },
  );
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === "string" ? data.title : "It's time for your medication!";
  const body = typeof data.body === "string" ? data.body : "Your scheduled dose is due now.";
  const doseId = safeId(data.doseId);
  const minutes = snoozeMinutes(data.snoozeMinutes);
  const snoozable = data.snoozable === true && !!doseId;
  const actions = [{ action: "open", title: "Open ShebaMed" }];
  if (snoozable) actions.push({ action: "snooze", title: `Snooze ${minutes} min` });
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        tag: typeof data.tag === "string" ? data.tag : undefined,
        renotify: false,
        requireInteraction: snoozable,
        icon: "/pwa-icon/192",
        badge: "/pwa-icon/badge",
        timestamp: Date.now(),
        actions,
        data: { url: safeUrl(data.url), notificationId: safeId(data.notificationId), doseId, snoozable, snoozeMinutes: minutes },
      }),
      broadcast({ type: "medadhere-notifications-changed" }),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = safeUrl(data.url);
  if (event.action === "snooze" && data.snoozable && safeId(data.doseId)) {
    event.waitUntil(snooze({ ...data, url }));
    return;
  }
  event.waitUntil(
    Promise.all([markRead(safeId(data.notificationId)), openUrl(url)]).then(() =>
      broadcast({ type: "medadhere-notifications-changed" }),
    ),
  );
});
