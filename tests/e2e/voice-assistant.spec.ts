import { expect, test } from "@playwright/test";

const syntheticPatient = {
  _id: "patient-voice-test",
  name: "Synthetic Voice Patient",
  role: "PATIENT",
  shebamedId: "SM-P-VOICE01",
  phoneE164: "+8801700000001",
  professionalStatus: null,
  status: "ACTIVE",
  createdAt: "2026-01-01T00:00:00.000Z",
};

test.describe("AI Voice Conversation Mode UI & controls", () => {
  test("preserves privacy gate when GROQ_STT_ENABLED is false and switches cleanly between voice and text", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/api/auth/me")) {
        await route.fulfill({ json: { user: syntheticPatient, profile: {} } });
        return;
      }
      if (url.pathname.endsWith("/api/access")) {
        await route.fulfill({ json: { requests: [], grants: [] } });
        return;
      }
      if (url.pathname.endsWith("/api/records")) {
        await route.fulfill({ json: { records: [] } });
        return;
      }
      if (url.pathname.endsWith("/api/ai/voice-status")) {
        await route.fulfill({ json: { available: false, ttsAvailable: false } });
        return;
      }
      if (url.pathname.endsWith("/api/ai/stream")) {
        const body = route.request().postDataJSON() as {
          question: string;
          sessionStart?: boolean;
        };
        const answer = body.sessionStart
          ? "Hello! Welcome to ShebaMed. How are you feeling today? Is there anything about your health that you would like to discuss?"
          : "I understand you have had headaches for three days. Where exactly is the headache?";
        await route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: [
            `data: ${JSON.stringify({ type: "status", stage: "retrieving" })}\n\n`,
            `data: ${JSON.stringify({ type: "delta", text: answer })}\n\n`,
            `data: ${JSON.stringify({
              type: "answer",
              answer: {
                answer,
                sources: [],
                intent: body.sessionStart ? "GREETING" : "HISTORY",
                pendingDocuments: 0,
                usedModel: false,
              },
            })}\n\n`,
          ].join(""),
        });
        return;
      }
      await route.fulfill({ json: {} });
    });

    await page.goto("/patient/ai-assistant");
    await expect(
      page.getByText(/Voice input is not enabled/i),
    ).toBeVisible();

    // Composer has Voice button directly beside Send button
    const voiceBtn = page.getByRole("button", { name: "Start voice conversation" });
    await expect(voiceBtn).toBeVisible();
    await voiceBtn.click();

    await expect(page.getByRole("region", { name: "Real-time voice medical conversation" })).toBeVisible();
    await expect(page.getByText(/Welcome to ShebaMed/i)).toBeVisible();
    await expect(page.getByText(/Voice transcription is disabled on this server/i)).toBeVisible();
    await expect(page.getByText(/Voice input gated/i)).toBeVisible({ timeout: 20_000 });

    // Switch back to text chat preserving greeting
    await page.getByRole("button", { name: "Switch to text chat" }).click();
    await expect(page.getByRole("textbox", { name: "Ask a question about your medical history" })).toBeVisible();
    await expect(page.getByText(/Welcome to ShebaMed/i)).toBeVisible();

    // Send text follow-up and verify responsive viewports
    await page.getByRole("textbox", { name: "Ask a question about your medical history" }).fill("I have had headaches for three days.");
    await page.getByRole("button", { name: "Send question" }).click();
    await expect(page.getByText(/Where exactly is the headache\?/i)).toBeVisible();

    for (const width of [320, 375, 768, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    }

    expect(errors).toEqual([]);
  });

  test("handles consent, active mic stream, mute, pause, interrupt, restart, and releases mic tracks on end", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    // Instrument MediaDevices with a real MediaStreamDestination track so Web Audio + VAD run end-to-end
    await page.addInitScript(() => {
      const stoppedTracks: string[] = [];
      (window as unknown as Record<string, unknown>).__stoppedTracks = stoppedTracks;
      (window as unknown as Record<string, unknown>).__activeTracks = 0;

      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            const ctx = new AudioContext();
            const dest = ctx.createMediaStreamDestination();
            const track = dest.stream.getAudioTracks()[0];
            const origStop = track.stop.bind(track);
            let stopped = false;
            track.stop = () => {
              if (stopped) return;
              stopped = true;
              stoppedTracks.push("audio");
              (window as unknown as Record<string, number>).__activeTracks -= 1;
              origStop();
              void ctx.close().catch(() => {});
            };
            (window as unknown as Record<string, number>).__activeTracks += 1;
            return dest.stream;
          },
        },
      });
    });

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/api/auth/me")) {
        await route.fulfill({ json: { user: syntheticPatient, profile: {} } });
        return;
      }
      if (url.pathname.endsWith("/api/access")) {
        await route.fulfill({ json: { requests: [], grants: [] } });
        return;
      }
      if (url.pathname.endsWith("/api/records")) {
        await route.fulfill({ json: { records: [] } });
        return;
      }
      if (url.pathname.endsWith("/api/ai/voice-status")) {
        await route.fulfill({
          json: { available: true, ttsAvailable: false, sttProvider: "groq-whisper", streamingChat: true },
        });
        return;
      }
      if (url.pathname.endsWith("/api/ai/stream")) {
        const body = route.request().postDataJSON() as { sessionStart?: boolean };
        const answer = body.sessionStart
          ? "Hello! Welcome to ShebaMed. How are you feeling today?"
          : "Thank you for sharing that.";
        await route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: `data: ${JSON.stringify({
            type: "answer",
            answer: {
              answer,
              sources: [],
              intent: "GREETING",
              pendingDocuments: 0,
              usedModel: false,
            },
          })}\n\n`,
        });
        return;
      }
      await route.fulfill({ json: {} });
    });

    await page.goto("/patient/ai-assistant");
    await page.getByRole("button", { name: "Start voice conversation" }).click();

    // Consent card must gate microphone activation
    await expect(page.getByText("Microphone & transcription consent")).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as Record<string, number>).__activeTracks),
    ).toBe(0);

    await page.getByRole("button", { name: /Agree & start voice conversation/i }).click();
    await expect(page.getByText(/Welcome to ShebaMed/i)).toBeVisible();
    const interruptBtn = page.getByRole("button", { name: "Interrupt AI and speak" });
    if (await interruptBtn.isVisible()) {
      await interruptBtn.click();
    }
    await expect(page.getByText("Listening", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    expect(
      await page.evaluate(() => (window as unknown as Record<string, number>).__activeTracks),
    ).toBe(1);

    // Mute and unmute
    await page.getByRole("button", { name: "Mute microphone" }).click();
    await expect(page.getByText("Microphone muted")).toBeVisible();
    await page.getByRole("button", { name: "Unmute microphone" }).click();
    await expect(page.getByText("Listening", { exact: true })).toBeVisible();

    // Pause and resume
    await page.getByRole("button", { name: "Pause conversation" }).click();
    await expect(page.getByText("Paused", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Resume conversation" }).click();
    await expect(page.getByText("Listening", { exact: true })).toBeVisible();

    // Restart conversation
    await page.getByRole("button", { name: "Restart voice conversation" }).click();
    await expect(page.getByText(/Welcome to ShebaMed/i)).toBeVisible();

    // Responsive check inside Voice Mode
    for (const width of [320, 375, 768, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    }

    // End conversation releases all microphone tracks
    await page.getByRole("button", { name: "End voice conversation" }).click();
    expect(
      await page.evaluate(() => (window as unknown as Record<string, number>).__activeTracks),
    ).toBe(0);
    expect(
      await page.evaluate(() => (window as unknown as Record<string, string[]>).__stoppedTracks),
    ).toContain("audio");

    expect(errors).toEqual([]);
  });

  test("handles microphone permission denial and network error gracefully", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            throw new DOMException("Permission denied", "NotAllowedError");
          },
        },
      });
    });

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/api/auth/me")) {
        await route.fulfill({ json: { user: syntheticPatient, profile: {} } });
        return;
      }
      if (url.pathname.endsWith("/api/access")) {
        await route.fulfill({ json: { requests: [], grants: [] } });
        return;
      }
      if (url.pathname.endsWith("/api/records")) {
        await route.fulfill({ json: { records: [] } });
        return;
      }
      if (url.pathname.endsWith("/api/ai/voice-status")) {
        await route.fulfill({ json: { available: true, ttsAvailable: false } });
        return;
      }
      if (url.pathname.endsWith("/api/ai/stream")) {
        const body = route.request().postDataJSON() as { sessionStart?: boolean };
        if (body.sessionStart) {
          await route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body: `data: ${JSON.stringify({
              type: "answer",
              answer: {
                answer: "Hello! Welcome to ShebaMed.",
                sources: [],
                intent: "GREETING",
                pendingDocuments: 0,
                usedModel: false,
              },
            })}\n\n`,
          });
          return;
        }
        await route.fulfill({
          status: 503,
          json: { error: "Service unavailable for test" },
        });
        return;
      }
      await route.fulfill({ json: {} });
    });

    await page.goto("/patient/ai-assistant");
    await page.getByRole("button", { name: "Start voice conversation" }).click();
    await page.getByRole("button", { name: /Agree & start voice conversation/i }).click();

    await expect(
      page.locator(".ai-voice-error-banner"),
    ).toContainText(/Microphone permission was denied/i);
    await expect(page.getByRole("button", { name: "Restart mic" })).toBeVisible();

    // Switch to text chat and verify API failure shows Retry without losing input flow
    await page.getByRole("button", { name: "Switch to text chat" }).click();
    await page.getByRole("textbox", { name: "Ask a question about your medical history" }).fill("Test error handling");
    await page.getByRole("button", { name: "Send question" }).click();
    await expect(page.getByText(/The last question could not be completed/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();

    expect(errors).toEqual([]);
  });
});
