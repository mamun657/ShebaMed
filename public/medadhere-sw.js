const fallbackUrl = "/patient/medications?tab=today";
const idPattern = /^[a-f0-9]{24}$/;
const snoozeMinutes = 10;

const defaults = {
  en: {
    title: "ShebaMed - Medication Reminder",
    body: "It is time for your scheduled medicine.",
    open: "Open ShebaMed",
    snooze: "Snooze 10 minutes",
    snoozeFailedTitle: "ShebaMed - Medication Reminder",
    snoozeFailedBody: "Could not snooze. Open ShebaMed to check your medicine.",
  },
  bn: {
    title: "ShebaMed - ওষুধের রিমাইন্ডার",
    body: "আপনার নির্ধারিত ওষুধ খাওয়ার সময় হয়েছে।",
    open: "ShebaMed খুলুন",
    snooze: "১০ মিনিট পরে মনে করান",
    snoozeFailedTitle: "ShebaMed - ওষুধের রিমাইন্ডার",
    snoozeFailedBody: "স্নুজ করা যায়নি। আপনার ওষুধ দেখতে ShebaMed খুলুন।",
  },
};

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

function localeOf(value) {
  return value === "bn" ? "bn" : "en";
}

async function broadcast(message) {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clients) client.postMessage(message);
}

async function request(path, method, body) {
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response;
}

async function markRead(notificationId) {
  if (!notificationId) return;
  try {
    await request("/api/medadhere/notifications/read", "POST", { ids: [notificationId] });
  } catch {
    await queueOfflineOperation({
      operationId: cryptoRandomId(),
      type: "NOTIFICATION_READ",
      ids: [notificationId],
      createdAt: new Date().toISOString(),
      attempts: 0,
    });
  }
}

function cryptoRandomId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function queueOfflineOperation(operation) {
  if (typeof indexedDB === "undefined") return;
  await new Promise((resolve, reject) => {
    const request = indexedDB.open("shebamed-medadhere", 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("operations"))
        database.createObjectStore("operations", { keyPath: "operationId" });
      if (!database.objectStoreNames.contains("schedules"))
        database.createObjectStore("schedules", { keyPath: "date" });
      if (!database.objectStoreNames.contains("metadata"))
        database.createObjectStore("metadata", { keyPath: "key" });
    };
    request.onsuccess = () => {
      const database = request.result;
      const tx = database.transaction("operations", "readwrite");
      tx.objectStore("operations").put(operation);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onabort = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  });
  if (self.registration && self.registration.sync)
    await self.registration.sync.register("medadhere-sync").catch(() => undefined);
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
  let ok = false;
  try {
    const response = await request(`/api/medadhere/doses/${data.doseId}/snooze`, "POST", { minutes: snoozeMinutes });
    ok = response.ok;
  } catch {
    await queueOfflineOperation({
      operationId: cryptoRandomId(),
      type: "DOSE_SNOOZE",
      doseId: data.doseId,
      minutes: snoozeMinutes,
      createdAt: new Date().toISOString(),
      attempts: 0,
    });
    await markRead(data.notificationId);
    await broadcast({ type: "medadhere-notifications-changed" });
    ok = true;
  }
  if (ok) {
    await markRead(data.notificationId);
    await broadcast({ type: "medadhere-notifications-changed" });
    return;
  }
  const text = defaults[localeOf(data.locale)];
  await self.registration.showNotification(text.snoozeFailedTitle, {
    body: text.snoozeFailedBody,
    tag: `snooze-failed-${data.doseId}`,
    icon: "/pwa-icon/192",
    badge: "/pwa-icon/badge",
    data: { url: data.url, notificationId: null, doseId: null, snoozable: false, locale: localeOf(data.locale) },
  });
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const locale = localeOf(data.locale);
  const text = defaults[locale];
  const title = typeof data.title === "string" ? data.title : text.title;
  const body = typeof data.body === "string" ? data.body : text.body;
  const doseId = safeId(data.doseId);
  const snoozable = data.snoozable === true && !!doseId;
  const labels = data.actions && typeof data.actions === "object" ? data.actions : {};
  const actions = [{ action: "open", title: typeof labels.open === "string" ? labels.open : text.open }];
  if (snoozable) actions.push({ action: "snooze", title: typeof labels.snooze === "string" ? labels.snooze : text.snooze });
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        tag: typeof data.tag === "string" ? data.tag : undefined,
        renotify: data.renotify === true,
        requireInteraction: snoozable,
        icon: "/pwa-icon/192",
        badge: "/pwa-icon/badge",
        timestamp: Date.now(),
        actions,
        data: {
          url: safeUrl(data.url),
          notificationId: safeId(data.notificationId),
          doseId,
          snoozable,
          locale,
        },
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

function subscriptionEndpoint(subscription) {
  return subscription && typeof subscription.endpoint === "string" ? subscription.endpoint : null;
}

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        let key = event.oldSubscription && event.oldSubscription.options && event.oldSubscription.options.applicationServerKey;
        if (!key) {
          const response = await request("/api/medadhere/reminders", "GET");
          if (!response.ok) return;
          const settings = await response.json();
          if (!settings.vapidPublicKey) return;
          key = settings.vapidPublicKey;
        }
        let subscription = event.newSubscription || null;
        if (!subscription) {
          const raw = typeof key === "string" ? key : null;
          let applicationServerKey = key;
          if (raw) {
            const base64 = (raw + "=".repeat((4 - (raw.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
            const binary = atob(base64);
            applicationServerKey = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index++) applicationServerKey[index] = binary.charCodeAt(index);
          }
          subscription = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey,
          });
        }
        const oldEndpoint = subscriptionEndpoint(event.oldSubscription);
        const posted = await request("/api/medadhere/push-subscriptions", "POST", subscription.toJSON());
        if (posted.ok && oldEndpoint && oldEndpoint !== subscription.endpoint)
          await request("/api/medadhere/push-subscriptions", "DELETE", { endpoint: oldEndpoint }).catch(() => undefined);
      } catch {
        return;
      }
    })(),
  );
});

self.addEventListener("sync", (event) => {
  if (event.tag !== "medadhere-sync") return;
  event.waitUntil(
    (async () => {
      if (typeof indexedDB === "undefined") return;
      const operations = await new Promise((resolve, reject) => {
        const request = indexedDB.open("shebamed-medadhere", 1);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains("operations"))
            database.createObjectStore("operations", { keyPath: "operationId" });
          if (!database.objectStoreNames.contains("schedules"))
            database.createObjectStore("schedules", { keyPath: "date" });
          if (!database.objectStoreNames.contains("metadata"))
            database.createObjectStore("metadata", { keyPath: "key" });
        };
        request.onsuccess = () => {
          const database = request.result;
          const tx = database.transaction("operations", "readonly");
          const getAll = tx.objectStore("operations").getAll();
          getAll.onsuccess = () => resolve(getAll.result);
          getAll.onerror = () => reject(getAll.error);
          tx.oncomplete = () => database.close();
        };
        request.onerror = () => reject(request.error);
      });
      for (const operation of operations) {
        const headers = {
          "Content-Type": "application/json",
          "Idempotency-Key": operation.operationId,
        };
        let path;
        let body;
        if (operation.type === "DOSE_STATUS") {
          path = `/api/medadhere/doses/${operation.doseId}/status`;
          body = { status: operation.status, notes: operation.notes };
        } else if (operation.type === "DOSE_SNOOZE") {
          path = `/api/medadhere/doses/${operation.doseId}/snooze`;
          body = { minutes: operation.minutes };
        } else {
          path = "/api/medadhere/notifications/read";
          body = { ids: operation.ids };
        }
        try {
          const response = await fetch(path, { method: "POST", credentials: "same-origin", headers, body: JSON.stringify(body) });
          if (!response.ok) continue;
          await new Promise((resolve, reject) => {
            const request = indexedDB.open("shebamed-medadhere", 1);
            request.onsuccess = () => {
              const database = request.result;
              const tx = database.transaction(["operations", "metadata"], "readwrite");
              tx.objectStore("operations").delete(operation.operationId);
              tx.objectStore("metadata").put({ key: "lastSyncedAt", value: new Date().toISOString() });
              tx.oncomplete = () => {
                database.close();
                resolve();
              };
              tx.onabort = () => reject(tx.error);
            };
            request.onerror = () => reject(request.error);
          });
        } catch {
          continue;
        }
      }
      await broadcast({ type: "medadhere-sync-complete" });
    })(),
  );
});
