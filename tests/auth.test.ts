import { describe, expect, it } from "vitest";
import { sessionCookieOptions, sessionExpiry } from "../lib/auth";

describe("authentication session policy", () => {
  const now = new Date("2026-01-15T12:00:00.000Z");

  it("keeps a persistent session valid through 72 hours and caps it at seven days", () => {
    const expiresAt = sessionExpiry(now);

    for (const hours of [24, 48, 72]) {
      expect(expiresAt.getTime()).toBeGreaterThan(
        now.getTime() + hours * 60 * 60 * 1000,
      );
    }
    expect(expiresAt.getTime() - now.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it("uses a browser-session cookie and shorter server expiry when persistence is declined", () => {
    const expiresAt = sessionExpiry(now, false);
    const cookie = sessionCookieOptions(false, expiresAt, true);

    expect(expiresAt.getTime() - now.getTime()).toBe(8 * 60 * 60 * 1000);
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
    expect(cookie).not.toHaveProperty("expires");
  });

  it("sets the persistent cookie expiry to the same instant as the server expiry", () => {
    const expiresAt = sessionExpiry(now);
    const cookie = sessionCookieOptions(true, expiresAt, true);

    expect(cookie.expires).toBe(expiresAt);
    expect(cookie).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
    });
  });
});
