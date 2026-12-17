import { describe, expect, it, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function createWorker() {
  const handlers = new Map<string, (event: never) => void>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const posted: { url: string; method: string; body: unknown }[] = [];
  const navigated: string[] = [];
  const messages: unknown[] = [];
  const vapidKey = Buffer.alloc(65, 1).toString("base64url");
  const vapidBytes = Uint8Array.from(Buffer.from(vapidKey, "base64url"));
  const subscribedKeys: Uint8Array[] = [];
  const client = {
    url: "http://localhost:3100/patient/medications",
    focus: async () => client,
    navigate: async (url: string) => {
      navigated.push(url);
      return client;
    },
    postMessage: (message: unknown) => messages.push(message),
  };
  const fetcher = async (url: string, init: RequestInit = {}) => {
    posted.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ vapidPublicKey: vapidKey, preferences: { webPush: true } }), { status: 200 });
  };
  const self = {
    location: { origin: "http://localhost:3100" },
    addEventListener: (type: string, handler: (event: never) => void) => handlers.set(type, handler),
    skipWaiting: () => undefined,
    clients: {
      matchAll: async () => [client],
      claim: async () => undefined,
      openWindow: async (url: string) => {
        navigated.push(`window:${url}`);
        return client;
      },
    },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      },
      pushManager: {
        subscribe: async (options: PushSubscriptionOptionsInit) => {
          subscribedKeys.push(new Uint8Array(options.applicationServerKey as ArrayBuffer));
          return {
            endpoint: "https://fcm.googleapis.com/fcm/send/new",
            options: { applicationServerKey: vapidBytes },
            toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: { p256dh: "x".repeat(88), auth: "y".repeat(22) } }),
          };
        },
      },
    },
    atob: (value: string) => Buffer.from(value, "base64").toString("binary"),
  };
  const context = vm.createContext({ self, fetch: fetcher, URL, atob: self.atob, Promise, Buffer, JSON, console });
  vm.runInContext(readFileSync("public/medadhere-sw.js", "utf8"), context);
  return { handlers, shown, posted, navigated, messages, self, vapidBytes, subscribedKeys };
}

const doseId = "a".repeat(24);
const notificationId = "b".repeat(24);
const payload = {
  title: "ShebaMed - Medication Reminder",
  body: "It is time for your scheduled medicine.",
  tag: `shebamed-dose-${doseId}`,
  renotify: true,
  url: "/patient/medications?tab=today&dose=" + doseId,
  notificationId,
  doseId,
  snoozable: true,
  locale: "en",
  actions: { open: "Open ShebaMed", snooze: "Snooze 10 minutes" },
};

const event = (data: Record<string, unknown>) => {
  let done: Promise<unknown> = Promise.resolve();
  return {
    data: { json: () => data },
    waitUntil: (promise: Promise<unknown>) => {
      done = promise;
    },
    done: () => done,
  };
};

const click = (data: Record<string, unknown>, action = "") => {
  let done: Promise<unknown> = Promise.resolve();
  return {
    notification: { data, close: () => undefined },
    action,
    waitUntil: (promise: Promise<unknown>) => {
      done = promise;
    },
    done: () => done,
  };
};

describe("medadhere service worker", () => {
  let sw: ReturnType<typeof createWorker>;
  beforeEach(() => {
    sw = createWorker();
  });

  it("shows a privacy-default notification with brand icon and actions on push", async () => {
    const push = event(payload);
    sw.handlers.get("push")!(push as never);
    await push.done();
    expect(sw.shown).toHaveLength(1);
    const { title, options } = sw.shown[0];
    expect(title).toBe("ShebaMed - Medication Reminder");
    expect(options.body).toBe("It is time for your scheduled medicine.");
    expect(options.icon).toBe("/pwa-icon/192");
    expect(options.badge).toBe("/pwa-icon/badge");
    expect(options.vibrate).toEqual([200, 100, 200]);
    expect(options.tag).toBe(payload.tag);
    expect(options.renotify).toBe(true);
    expect(options.actions).toEqual([
      { action: "open", title: "Open ShebaMed" },
      { action: "snooze", title: "Snooze 10 minutes" },
    ]);
    expect(options.data).toMatchObject({ doseId, notificationId, snoozable: true, locale: "en" });
  });

  it("navigates an existing client to the dose url on a body click without hitting the status endpoint", async () => {
    const body = click({ url: payload.url, notificationId, doseId, snoozable: true });
    sw.handlers.get("notificationclick")!(body as never);
    await body.done();
    expect(sw.navigated).toEqual([payload.url]);
    expect(sw.posted.map((call) => call.url)).toEqual(["/api/medadhere/notifications/read"]);
    expect(sw.posted.every((call) => !call.url.includes("/status"))).toBe(true);
  });

  it("posts a 10-minute snooze on the snooze action", async () => {
    const snoozeClick = click({ url: payload.url, notificationId, doseId, snoozable: true, locale: "en" }, "snooze");
    sw.handlers.get("notificationclick")!(snoozeClick as never);
    await snoozeClick.done();
    expect(sw.posted[0]).toEqual({ url: `/api/medadhere/doses/${doseId}/snooze`, method: "POST", body: { minutes: 10 } });
    expect(sw.posted[1]).toEqual({ url: "/api/medadhere/notifications/read", method: "POST", body: { ids: [notificationId] } });
    expect(sw.shown).toHaveLength(0);
  });

  it("re-subscribes and posts the new subscription on pushsubscriptionchange", async () => {
    const oldEndpoint = "https://fcm.googleapis.com/fcm/send/old";
    const change = {
      oldSubscription: { endpoint: oldEndpoint, options: { applicationServerKey: null }, unsubscribe: async () => true },
      newSubscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/new",
        options: { applicationServerKey: sw.vapidBytes },
        unsubscribe: async () => true,
        toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: { p256dh: "x".repeat(88), auth: "y".repeat(22) } }),
      },
      waitUntil: (p: Promise<unknown>) => {
        done = p;
      },
      done: () => done,
    };
    let done: Promise<unknown> = Promise.resolve();
    sw.handlers.get("pushsubscriptionchange")!(change as never);
    await change.done();
    const calls = sw.posted.map((entry) => `${entry.method} ${entry.url}`);
    expect(calls).toContain("GET /api/medadhere/reminders");
    expect(calls).toContain("POST /api/medadhere/push-subscriptions");
    expect(calls).toContain("DELETE /api/medadhere/push-subscriptions");
    expect(sw.posted.find((entry) => entry.method === "DELETE")?.body).toEqual({ endpoint: oldEndpoint });
  });

  it("replaces a subscription using the current VAPID key after key rotation", async () => {
    let oldRemoved = false;
    const change = {
      oldSubscription: { endpoint: "https://fcm.googleapis.com/fcm/send/old-key", options: { applicationServerKey: Uint8Array.from([1, 2, 3]) } },
      newSubscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/stale-key",
        options: { applicationServerKey: Uint8Array.from([1, 2, 3]) },
        unsubscribe: async () => {
          oldRemoved = true;
          return true;
        },
        toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/stale-key", keys: { p256dh: "x".repeat(88), auth: "y".repeat(22) } }),
      },
      waitUntil: (promise: Promise<unknown>) => {
        done = promise;
      },
      done: () => done,
    };
    let done: Promise<unknown> = Promise.resolve();
    sw.handlers.get("pushsubscriptionchange")!(change as never);
    await change.done();
    expect(oldRemoved).toBe(true);
    expect(sw.subscribedKeys).toEqual([sw.vapidBytes]);
    expect(sw.posted.find((entry) => entry.method === "POST")?.body).toMatchObject({
      endpoint: "https://fcm.googleapis.com/fcm/send/new",
      locale: "en",
    });
    expect(sw.posted.find((entry) => entry.method === "DELETE")?.body).toEqual({
      endpoint: "https://fcm.googleapis.com/fcm/send/old-key",
    });
  });
});
