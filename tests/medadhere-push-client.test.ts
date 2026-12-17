import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/client-api", () => ({ api: vi.fn() }));

import { api } from "@/lib/client-api";
import { enableDevicePush } from "../components/medications/push-client";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("medication push client permission lifecycle", () => {
  it("does not register or persist a subscription when permission is denied", async () => {
    const requestPermission = vi.fn().mockResolvedValue("denied");
    vi.stubGlobal("Notification", { requestPermission });

    await expect(enableDevicePush("public-key", "en")).resolves.toBe("denied");

    expect(requestPermission).toHaveBeenCalledOnce();
    expect(api).not.toHaveBeenCalled();
  });

  it("waits for an active service worker and registers the granted device subscription", async () => {
    const subscription = {
      options: { applicationServerKey: Uint8Array.from(Buffer.alloc(65, 1)) },
      toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/device", keys: { p256dh: "p".repeat(88), auth: "a".repeat(22) } }),
    };
    const register = vi.fn().mockResolvedValue({ active: { state: "activated" } });
    const registration = {
      active: { state: "activated" },
      pushManager: {
        getSubscription: vi.fn().mockResolvedValue(null),
        subscribe: vi.fn().mockResolvedValue(subscription),
      },
    } as unknown as ServiceWorkerRegistration;
    const localStorage = { removeItem: vi.fn() };
    vi.stubGlobal("Notification", { requestPermission: vi.fn().mockResolvedValue("granted") });
    vi.stubGlobal("navigator", { serviceWorker: { register, ready: Promise.resolve(registration) } });
    vi.stubGlobal("window", { localStorage });

    await expect(
      enableDevicePush(Buffer.from(subscription.options.applicationServerKey).toString("base64url"), "bn"),
    ).resolves.toBe("granted");

    expect(register).toHaveBeenCalledWith("/medadhere-sw.js", { scope: "/", updateViaCache: "none" });
    expect(registration.pushManager.subscribe).toHaveBeenCalledOnce();
    expect(api).toHaveBeenCalledWith("medadhere/push-subscriptions", "POST", {
      ...subscription.toJSON(),
      locale: "bn",
    });
    expect(localStorage.removeItem).toHaveBeenCalledWith("shebamed-push-device-off");
  });
});
