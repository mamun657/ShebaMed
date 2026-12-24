import { describe, it, expect } from "vitest";
import { once } from "node:events";
import { createServer } from "node:http";
import { TokenVerifier } from "livekit-server-sdk";
import {
  appointmentView,
  buildConsultationToken,
  canJoin,
  canTransition,
  freeSlots,
  generateSlots,
  inJoinWindow,
  isExpiredAppointment,
  livekitHttpUrl,
  roomNameFor,
  telemedicineConfig,
  telemedicineDiagnostics,
  telemedicineConsentHash,
  telemedicineConsentVersion,
  tokenTtlSeconds,
} from "../lib/telemedicine";

describe("appointment state machine", () => {
  it.each([
    ["REQUESTED", "CONFIRMED", "DOCTOR", true],
    ["REQUESTED", "REJECTED", "DOCTOR", true],
    ["REQUESTED", "CANCELLED", "PATIENT", true],
    ["REQUESTED", "CANCELLED", "DOCTOR", true],
    ["CONFIRMED", "IN_PROGRESS", "SYSTEM", true],
    ["CONFIRMED", "CANCELLED", "PATIENT", true],
    ["CONFIRMED", "CANCELLED", "DOCTOR", true],
    ["CONFIRMED", "CONFIRMED", "DOCTOR", true],
    ["IN_PROGRESS", "COMPLETED", "DOCTOR", true],
    ["REQUESTED", "CONFIRMED", "PATIENT", false],
    ["REQUESTED", "REJECTED", "PATIENT", false],
    ["REQUESTED", "IN_PROGRESS", "SYSTEM", false],
    ["CONFIRMED", "IN_PROGRESS", "DOCTOR", false],
    ["CONFIRMED", "COMPLETED", "DOCTOR", false],
    ["IN_PROGRESS", "COMPLETED", "PATIENT", false],
    ["IN_PROGRESS", "CANCELLED", "DOCTOR", false],
    ["COMPLETED", "CANCELLED", "DOCTOR", false],
    ["CANCELLED", "CONFIRMED", "DOCTOR", false],
    ["REJECTED", "CONFIRMED", "DOCTOR", false],
    ["REQUESTED", "REQUESTED", "DOCTOR", false],
  ] as const)("canTransition %s -> %s as %s = %s", (from, to, actor, allowed) =>
    expect(canTransition(from, to, actor)).toBe(allowed),
  );
});

const sundayAvailability = {
  weekly: [{ weekday: 0, start: "09:00", end: "10:00" }],
  slotMinutes: 20 as const,
};

describe("slot generation (Asia/Dhaka)", () => {
  it("produces 20-minute slots in UTC for a Sunday window", () => {
    // 2026-12-13 is a Sunday; 09:00 Asia/Dhaka = 03:00 UTC.
    const slots = generateSlots("2026-12-13", sundayAvailability);
    expect(slots.map((s) => s.toISOString())).toEqual([
      "2026-12-13T03:00:00.000Z",
      "2026-12-13T03:20:00.000Z",
      "2026-12-13T03:40:00.000Z",
    ]);
  });
  it("returns nothing on a weekday without availability", () =>
    expect(generateSlots("2026-12-14", sundayAvailability)).toEqual([]));
  it("excludes taken and too-soon slots", () => {
    const slots = generateSlots("2026-12-13", sundayAvailability);
    const now = new Date("2026-12-13T02:50:00.000Z");
    expect(
      freeSlots(slots, ["2026-12-13T03:20:00.000Z"], now).map((s) =>
        s.toISOString(),
      ),
    ).toEqual(["2026-12-13T03:40:00.000Z"]);
    // 15-minute lead boundary: at 03:05Z the 03:20 slot is still bookable,
    // one millisecond later it is too close.
    expect(
      freeSlots(slots, [], new Date("2026-12-13T03:05:00.000Z")),
    ).toEqual([
      new Date("2026-12-13T03:20:00.000Z"),
      new Date("2026-12-13T03:40:00.000Z"),
    ]);
    expect(
      freeSlots(slots, [], new Date("2026-12-13T03:05:00.001Z")),
    ).toEqual([new Date("2026-12-13T03:40:00.000Z")]);
  });
});

const confirmed = (over: object = {}) => ({
  status: "CONFIRMED",
  startAt: new Date("2026-12-13T04:00:00.000Z"),
  endAt: new Date("2026-12-13T04:20:00.000Z"),
  ...over,
});

describe("join window and expiry", () => {
  it("allows joining 10 minutes early to 30 minutes after end", () => {
    const a = confirmed();
    expect(inJoinWindow(a, new Date("2026-12-13T03:49:59.000Z"))).toBe(false);
    expect(inJoinWindow(a, new Date("2026-12-13T03:50:00.000Z"))).toBe(true);
    expect(inJoinWindow(a, new Date("2026-12-13T04:50:00.000Z"))).toBe(true);
    expect(inJoinWindow(a, new Date("2026-12-13T04:50:01.000Z"))).toBe(false);
  });
  it("marks requested/confirmed past endAt+30min as expired", () => {
    expect(
      isExpiredAppointment(confirmed(), new Date("2026-12-13T04:50:01.000Z")),
    ).toBe(true);
    expect(
      isExpiredAppointment(
        confirmed({ status: "IN_PROGRESS" }),
        new Date("2026-12-13T04:50:01.000Z"),
      ),
    ).toBe(false);
  });
  it("canJoin needs confirmed/in-progress status, window and configuration", () => {
    const a = confirmed();
    const now = new Date("2026-12-13T04:00:00.000Z");
    expect(canJoin(a, now, true)).toBe(true);
    expect(canJoin(a, now, false)).toBe(false);
    expect(canJoin(confirmed({ status: "REQUESTED" }), now, true)).toBe(false);
    const view = appointmentView(a, now, true);
    expect(view.expired).toBe(false);
    expect(view.canJoin).toBe(true);
  });
  it("does not expose room-termination worker internals in appointment responses", () => {
    const view = appointmentView(
      {
        ...confirmed(),
        _id: "appointment",
        roomTerminationStatus: "RETRYING",
        roomTerminationLeaseId: "internal-lease",
        roomTerminationNextAttemptAt: new Date(),
      },
      new Date("2026-12-13T04:00:00.000Z"),
      true,
    );
    expect(view).not.toHaveProperty("roomTerminationStatus");
    expect(view).not.toHaveProperty("roomTerminationLeaseId");
    expect(view).not.toHaveProperty("roomTerminationNextAttemptAt");
  });
});

describe("telemedicine configuration", () => {
  const base = {
    LIVEKIT_URL: "ws://127.0.0.1:7880",
    LIVEKIT_API_KEY: "key",
    LIVEKIT_API_SECRET: "secret",
    NEXT_PUBLIC_APP_URL: "https://app.example.com",
  };
  it("is disabled without the flag or credentials", () => {
    expect(telemedicineConfig({ ...base }).enabled).toBe(false);
    expect(
      telemedicineConfig({ ...base, TELEMEDICINE_ENABLED: "true" }).enabled,
    ).toBe(true);
    expect(
      telemedicineConfig({ TELEMEDICINE_ENABLED: "true", LIVEKIT_URL: "ws://x" })
        .enabled,
    ).toBe(false);
  });
  it("requires secure WebSocket signalling in production", () => {
    expect(
      telemedicineConfig({
        ...base,
        TELEMEDICINE_ENABLED: "true",
        NODE_ENV: "production",
      }).enabled,
    ).toBe(false);
    expect(
      telemedicineConfig({
        ...base,
        LIVEKIT_URL: "wss://rtc.example.com",
        TELEMEDICINE_ENABLED: "true",
        NODE_ENV: "production",
      }).enabled,
    ).toBe(true);
    expect(
      telemedicineConfig({
        ...base,
        LIVEKIT_URL: "ws://127.0.0.1:7880",
        TELEMEDICINE_ENABLED: "true",
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://localhost:3100",
      }).enabled,
    ).toBe(true);
  });
  it("accepts LiveKit Cloud WSS URLs and rejects malformed credentials", () => {
    expect(
      telemedicineConfig({
        ...base,
        LIVEKIT_URL: "wss://shebamed-example.livekit.cloud",
        TELEMEDICINE_ENABLED: "true",
        NODE_ENV: "production",
      }).enabled,
    ).toBe(true);
    expect(
      telemedicineConfig({
        ...base,
        TELEMEDICINE_ENABLED: "true",
        LIVEKIT_API_SECRET: "secret with whitespace",
      }).enabled,
    ).toBe(false);
    expect(
      telemedicineConfig({
        ...base,
        LIVEKIT_URL: "wss://rtc.example.com",
        TELEMEDICINE_ENABLED: "true",
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "http://app.example.com",
      }).enabled,
    ).toBe(false);
    expect(
      telemedicineConfig({
        ...base,
        TELEMEDICINE_ENABLED: "true",
        LIVEKIT_URL: "wss://rtc.example.com/livekit",
      }).enabled,
    ).toBe(false);
  });
  it("reports missing configuration names without returning credential values", async () => {
    const diagnostics = await telemedicineDiagnostics(
      {
        TELEMEDICINE_ENABLED: "true",
        LIVEKIT_URL: "wss://rtc.example.com",
        LIVEKIT_API_KEY: "private-key-value",
        LIVEKIT_API_SECRET: "",
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://app.example.com",
      },
      new Date("2026-12-18T00:00:00.000Z"),
    );
    expect(diagnostics).toMatchObject({
      enabled: false,
      provider: "not_checked",
      blockers: ["LIVEKIT_API_SECRET"],
    });
    expect(JSON.stringify(diagnostics)).not.toContain("private-key-value");
  });
  it("disables telemedicine when LiveKit rejects the configured credentials", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(401).end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Local test server did not bind.");
    const apiKey = "diagnostic-api-key";
    const apiSecret = "diagnostic-api-secret";
    try {
      const diagnostics = await telemedicineDiagnostics({
        TELEMEDICINE_ENABLED: "true",
        LIVEKIT_URL: `ws://127.0.0.1:${address.port}`,
        LIVEKIT_API_KEY: apiKey,
        LIVEKIT_API_SECRET: apiSecret,
        NEXT_PUBLIC_APP_URL: "http://localhost:3000",
        NODE_ENV: "test",
      });
      expect(diagnostics).toMatchObject({
        enabled: false,
        provider: "unavailable",
        blockers: ["LiveKit API connection or credentials could not be verified"],
      });
      expect(JSON.stringify(diagnostics)).not.toContain(apiKey);
      expect(JSON.stringify(diagnostics)).not.toContain(apiSecret);
    } finally {
      server.close();
      await once(server, "close");
    }
  });
  it("derives the http URL and room name", () => {
    expect(livekitHttpUrl("ws://127.0.0.1:7880")).toBe("http://127.0.0.1:7880");
    expect(livekitHttpUrl("wss://lk.example.com")).toBe(
      "https://lk.example.com",
    );
    expect(livekitHttpUrl("wss://shebamed-example.livekit.cloud")).toBe(
      "https://shebamed-example.livekit.cloud",
    );
    expect(roomNameFor("a".repeat(24))).toBe(`shebamed-appt-${"a".repeat(24)}`);
  });
});

describe("consultation token", () => {
  it("mints a JWT with a constrained video grant", async () => {
    const config = { apiKey: "testkey", apiSecret: "x".repeat(40) };
    const jwt = await buildConsultationToken(config, {
      identity: "patient-abc",
      name: "Synthetic Patient",
      role: "PATIENT",
      room: "shebamed-appt-test",
    }).toJwt();
    const claims = await new TokenVerifier(
      config.apiKey,
      config.apiSecret,
    ).verify(jwt);
    expect(claims.sub).toBe("patient-abc");
    expect(claims.name).toBe("Synthetic Patient");
    expect(claims.metadata).toBe(JSON.stringify({ role: "PATIENT" }));
    const payload = JSON.parse(
      Buffer.from(jwt.split(".")[1], "base64url").toString(),
    );
    expect(payload.exp - payload.nbf).toBe(tokenTtlSeconds);
    const video = claims.video!;
    expect(video.room).toBe("shebamed-appt-test");
    expect(video.roomJoin).toBe(true);
    expect(video.roomCreate).toBe(false);
    expect(video.canPublish).toBe(true);
    expect(video.canSubscribe).toBe(true);
    expect(video.canPublishData).toBe(true);
    expect(video.canUpdateOwnMetadata).toBe(false);
    expect([...(video.canPublishSources ?? [])].sort()).toEqual([
      "camera",
      "microphone",
    ]);
  });
});

describe("consent", () => {
  it("has a pinned version and a sha256 text hash", () => {
    expect(telemedicineConsentVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(telemedicineConsentHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
