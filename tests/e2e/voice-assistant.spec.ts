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
    let sessionStartCount = 0;
    const longAnswer = Array.from(
      { length: 48 },
      (_, index) =>
        `Synthetic detail ${index + 1}: This long mock response verifies that voice history remains readable and scrollable.`,
    ).join("\n");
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
        if (body.sessionStart) sessionStartCount += 1;
        const answer = body.sessionStart
          ? "Hello!"
          : body.question === "Request detailed response"
            ? longAnswer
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
    const voiceBtn = page.getByRole("button", { name: "Open voice conversation mode" });
    await expect(voiceBtn).toBeVisible();
    await expect(voiceBtn).toBeEnabled();
    await voiceBtn.click();

    await expect(page.getByRole("region", { name: "Real-time voice medical conversation" })).toBeVisible();
    await expect(page.locator(".ai-voice-transcript").getByText("Hello!", { exact: true })).toHaveCount(1);
    expect(sessionStartCount).toBe(1);
    await expect(page.getByText(/Voice transcription is disabled on this server/i)).toBeVisible();
    await expect(page.getByText(/Voice input gated/i)).toBeVisible({ timeout: 20_000 });
    const mascot = page.getByRole("img", { name: "ShebaMed voice assistant mascot" });
    await expect(mascot).toBeVisible();
    await expect
      .poll(() =>
        mascot.evaluate(
          (image) =>
            image instanceof HTMLImageElement &&
            image.complete &&
            image.naturalWidth > 0 &&
            image.naturalHeight > 0,
        ),
      )
      .toBe(true);

    // Switch back to text chat preserving greeting
    await page.getByRole("button", { name: "Switch to text chat" }).click();
    await expect(page.getByRole("textbox", { name: "Ask a question about your medical history" })).toBeVisible();
    await expect(page.getByText("Hello!", { exact: true })).toHaveCount(1);
    expect(sessionStartCount).toBe(1);

    await page.getByRole("button", { name: "Open voice conversation mode" }).click();
    await expect(page.getByRole("region", { name: "Real-time voice medical conversation" })).toBeVisible();
    await expect(page.locator(".ai-voice-transcript").getByText("Hello!", { exact: true })).toHaveCount(1);
    expect(sessionStartCount).toBe(1);
    await page.getByRole("button", { name: "Switch to text chat" }).click();

    // Send text follow-up and verify responsive viewports
    await page.getByRole("textbox", { name: "Ask a question about your medical history" }).fill("I have had headaches for three days.");
    await page.getByRole("button", { name: "Send question" }).click();
    await expect(page.getByText(/Where exactly is the headache\?/i)).toBeVisible();
    await expect(page.locator(".chat-thread .chat-message.assistant")).toHaveCount(2);
    for (const [index, question] of [
      "Request detailed response",
      "Another synthetic question",
      "One more synthetic question",
      "A final synthetic question",
    ].entries()) {
      await page.getByRole("textbox", { name: "Ask a question about your medical history" }).fill(question);
      await page.getByRole("button", { name: "Send question" }).click();
      await expect(page.locator(".chat-thread .chat-message.assistant")).toHaveCount(
        index + 3,
      );
    }

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.getByRole("button", { name: "Open voice conversation mode" }).click();
    await expect(
      page.getByRole("region", { name: "Real-time voice medical conversation" }),
    ).toBeVisible();
    const transcript = page.locator(".ai-voice-transcript");
    await expect(transcript.locator(".ai-voice-turn")).toHaveCount(11);
    const longAnswerParagraph = transcript
      .locator(".ai-voice-turn.assistant p")
      .filter({ hasText: "Synthetic detail 1:" });
    await expect(longAnswerParagraph).toHaveCount(1);
    expect(await longAnswerParagraph.textContent()).toBe(longAnswer);
    const desktopTranscriptHeight = await transcript.evaluate(
      (element) => element.getBoundingClientRect().height,
    );
    expect(desktopTranscriptHeight).toBeGreaterThan(180);
    await expect
      .poll(() =>
        transcript.evaluate(
          (element) =>
            element.scrollHeight - element.clientHeight - element.scrollTop,
        ),
      )
      .toBeLessThan(32);

    for (const width of [320, 375, 768, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        transcript.evaluate((element) => element.getBoundingClientRect().height),
      )
      .toBeGreaterThanOrEqual(260);

    expect(errors).toEqual([]);
  });

  test("handles consent, active mic stream, mute, pause, interrupt, restart, and releases mic tracks on end", async ({
    page,
  }) => {
    const errors: string[] = [];
    let sessionStartCount = 0;
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    // Instrument MediaDevices with a real MediaStreamDestination track so Web Audio + VAD run end-to-end
    await page.addInitScript(() => {
      const stoppedTracks: string[] = [];
      (window as unknown as Record<string, unknown>).__stoppedTracks = stoppedTracks;
      (window as unknown as Record<string, unknown>).__activeTracks = 0;
      const spokenMessages: string[] = [];
      (window as unknown as Record<string, unknown>).__spokenVoiceMessages =
        spokenMessages;

      class MockSpeechUtterance extends EventTarget {
        constructor(readonly text: string) {
          super();
        }
      }

      Object.defineProperty(window, "SpeechSynthesisUtterance", {
        configurable: true,
        value: MockSpeechUtterance,
      });
      Object.defineProperty(window.speechSynthesis, "getVoices", {
        configurable: true,
        value: () => [
          {
            name: "Test English",
            lang: "en-US",
            localService: true,
            default: true,
            voiceURI: "Test English",
          },
          {
            name: "Test Bengali",
            lang: "bn-BD",
            localService: true,
            default: false,
            voiceURI: "Test Bengali",
          },
        ],
      });
      Object.defineProperty(window.speechSynthesis, "speak", {
        configurable: true,
        value: (utterance: SpeechSynthesisUtterance) => {
          spokenMessages.push(utterance.text);
        },
      });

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
        if (body.sessionStart) sessionStartCount += 1;
        const answer = body.sessionStart
          ? "Hello!"
          : "Thank you for sharing that.";
        const events = [
          ...(body.sessionStart
            ? [
                `data: ${JSON.stringify({
                  type: "sentence",
                  text: answer,
                  language: "Bangla",
                  index: 0,
                })}\n\n`,
              ]
            : []),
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
        ];
        await route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: events.join(""),
        });
        return;
      }
      await route.fulfill({ json: {} });
    });

    await page.goto("/patient/ai-assistant");
    await page.getByRole("button", { name: "Open voice conversation mode" }).click();

    // Consent card must gate microphone activation
    await expect(page.getByText("Microphone & transcription consent")).toBeVisible();
    await page.getByRole("combobox", { name: "Voice conversation language" }).selectOption("Bangla");
    expect(sessionStartCount).toBe(0);
    const mascot = page.getByRole("img", { name: "ShebaMed voice assistant mascot" });
    await expect(mascot).toBeVisible();
    const mascotSvgResponse = await page.request.get("/images/shebamed-assistant.svg");
    expect(mascotSvgResponse.ok()).toBe(true);
    const mascotSvg = await mascotSvgResponse.text();
    expect(mascotSvg).toContain('class="sba-svg"');
    expect(mascotSvg).not.toContain('class="sba-svg sba-demo"');
    const speakingAnimation = await mascot.evaluate((image) => {
      const orb = image.closest(".ai-voice-orb");
      orb?.classList.add("state-speaking");
      const animation = getComputedStyle(image).animationName;
      orb?.classList.remove("state-speaking");
      return animation;
    });
    expect(speakingAnimation).toBe("ai-voice-mascot-speak");
    expect(
      await page.evaluate(() => (window as unknown as Record<string, number>).__activeTracks),
    ).toBe(0);

    for (const viewport of [
      { width: 1920, height: 1080 },
      { width: 1600, height: 900 },
      { width: 1366, height: 768 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(viewport);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              Math.max(
                document.documentElement.scrollHeight,
                document.body.scrollHeight,
              ),
          ),
        )
        .toBeLessThanOrEqual(viewport.height);
      await expect(page.getByRole("button", { name: /Agree & start voice conversation/i })).toBeVisible();
      const consentBounds = await page.locator(".ai-voice-consent-card").boundingBox();
      const stageBounds = await page.locator(".ai-voice-stage").boundingBox();
      expect(consentBounds).not.toBeNull();
      expect(stageBounds).not.toBeNull();
      expect(consentBounds!.y + consentBounds!.height).toBeLessThanOrEqual(viewport.height);
      expect(consentBounds!.y).toBeGreaterThanOrEqual(stageBounds!.y);
      expect(consentBounds!.y + consentBounds!.height).toBeLessThanOrEqual(
        stageBounds!.y + stageBounds!.height,
      );
    }
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(1024);
    await expect(page.getByRole("button", { name: /Agree & start voice conversation/i })).toBeVisible();
    const tabletConsentBounds = await page.locator(".ai-voice-consent-card").boundingBox();
    const tabletStageBounds = await page.locator(".ai-voice-stage").boundingBox();
    expect(tabletConsentBounds).not.toBeNull();
    expect(tabletStageBounds).not.toBeNull();
    expect(tabletConsentBounds!.y + tabletConsentBounds!.height).toBeLessThanOrEqual(
      tabletStageBounds!.y + tabletStageBounds!.height,
    );

    const consentButton = page.getByRole("button", {
      name: /Agree & start voice conversation/i,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await consentButton.boundingBox())?.height).toBeGreaterThanOrEqual(
      44,
    );
    await page.setViewportSize({ width: 1024, height: 768 });
    await consentButton.click();
    await expect(page.locator(".ai-voice-transcript").getByText("Hello!", { exact: true })).toHaveCount(1);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __spokenVoiceMessages: string[] })
              .__spokenVoiceMessages.length,
        ),
      )
      .toBe(1);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __spokenVoiceMessages: string[] })
            .__spokenVoiceMessages,
      ),
    ).toEqual(["Hello!"]);
    expect(sessionStartCount).toBe(1);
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
    expect(sessionStartCount).toBe(1);

    // Restart conversation
    await page.getByRole("button", { name: "Restart voice conversation" }).click();
    await expect(page.locator(".ai-voice-transcript").getByText("Hello!", { exact: true })).toHaveCount(1);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __spokenVoiceMessages: string[] })
              .__spokenVoiceMessages.length,
        ),
      )
      .toBe(2);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __spokenVoiceMessages: string[] })
            .__spokenVoiceMessages,
      ),
    ).toEqual(["Hello!", "Hello!"]);
    expect(sessionStartCount).toBe(2);

    // Desktop targets must fit the whole voice interface without document scrolling.
    const desktopViewports = [
      { width: 1920, height: 1080, minOrb: 232 },
      { width: 1600, height: 900, minOrb: 200 },
      { width: 1366, height: 768, minOrb: 172 },
      { width: 1280, height: 720, minOrb: 158 },
    ];
    for (const viewport of desktopViewports) {
      await page.setViewportSize(viewport);
      if (viewport.width === 1366) {
        await page.locator(".ai-voice-hint").evaluate((element) => {
          element.textContent =
            "Microphone audio is ignored while the assistant speaks to prevent audio feedback.";
        });
      }
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              Math.max(
                document.documentElement.scrollHeight,
                document.body.scrollHeight,
              ),
          ),
        )
        .toBeLessThanOrEqual(viewport.height);
      await expect(page.locator(".page-heading h1")).toBeVisible();
      await expect(page.getByRole("button", { name: "Mute microphone" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Pause conversation" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Restart voice conversation" })).toBeVisible();
      await expect(page.getByRole("button", { name: "End voice conversation" })).toBeVisible();
      if (viewport.width === 1366) {
        for (const name of [
          "Mute microphone",
          "Pause conversation",
          "Restart voice conversation",
          "End voice conversation",
        ]) {
          await expect(page.getByRole("button", { name })).toBeInViewport();
        }
      }
      const toolbarBounds = await page.locator(".ai-voice-dock").boundingBox();
      const stageBounds = await page.locator(".ai-voice-stage").boundingBox();
      expect(toolbarBounds).not.toBeNull();
      expect(stageBounds).not.toBeNull();
      expect(toolbarBounds!.y + toolbarBounds!.height).toBeLessThanOrEqual(
        stageBounds!.y + stageBounds!.height,
      );
      expect(toolbarBounds!.y + toolbarBounds!.height).toBeLessThanOrEqual(
        viewport.height,
      );

      const orb = await page.locator(".ai-voice-orb").evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const parentBounds = element.parentElement!.getBoundingClientRect();
        return {
          width: bounds.width,
          height: bounds.height,
          centerOffset: Math.abs(
            bounds.left + bounds.width / 2 -
              (parentBounds.left + parentBounds.width / 2),
          ),
          insideViewport: bounds.left >= 0 && bounds.right <= window.innerWidth,
        };
      });
      expect(orb.width, `orb too small at ${viewport.width}x${viewport.height}`).toBeGreaterThanOrEqual(viewport.minOrb);
      expect(Math.abs(orb.width - orb.height), `orb distorted at ${viewport.width}x${viewport.height}`).toBeLessThan(1);
      expect(orb.centerOffset, `orb off-center at ${viewport.width}x${viewport.height}`).toBeLessThan(1);
      expect(orb.insideViewport, `orb clipped at ${viewport.width}x${viewport.height}`).toBe(true);
    }

    // Tablet and mobile keep the mascot centered and avoid horizontal overflow.
    for (const viewport of [
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 360, height: 800 },
    ]) {
      await page.setViewportSize(viewport);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(viewport.width);
      const orb = await page.locator(".ai-voice-orb").evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const parentBounds = element.parentElement!.getBoundingClientRect();
        return {
          width: bounds.width,
          height: bounds.height,
          centerOffset: Math.abs(
            bounds.left + bounds.width / 2 -
              (parentBounds.left + parentBounds.width / 2),
          ),
          insideViewport: bounds.left >= 0 && bounds.right <= window.innerWidth,
        };
      });
      expect(orb.width, `orb too small at ${viewport.width}px`).toBeGreaterThanOrEqual(172);
      expect(Math.abs(orb.width - orb.height), `orb distorted at ${viewport.width}px`).toBeLessThan(1);
      expect(orb.centerOffset, `orb off-center at ${viewport.width}px`).toBeLessThan(1);
      expect(orb.insideViewport, `orb clipped at ${viewport.width}px`).toBe(true);
      const toolbarBounds = await page.locator(".ai-voice-dock").boundingBox();
      const stageBounds = await page.locator(".ai-voice-stage").boundingBox();
      expect(toolbarBounds).not.toBeNull();
      expect(stageBounds).not.toBeNull();
      expect(toolbarBounds!.y + toolbarBounds!.height).toBeLessThanOrEqual(
        stageBounds!.y + stageBounds!.height,
      );
      await page.locator(".ai-voice-dock").scrollIntoViewIfNeeded();
      await expect(
        page.getByRole("button", { name: "End voice conversation" }),
      ).toBeInViewport();
      await page.evaluate(() => window.scrollTo(0, 0));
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

  test("transcribes, reviews, answers, speaks, and resumes listening across Bangla and English turns", async ({
    page,
  }) => {
    let transcriptionCount = 0;
    const submittedQuestions: string[] = [];

    await page.addInitScript(() => {
      const context = new AudioContext();
      const destination = context.createMediaStreamDestination();
      let processor: ScriptProcessorNode | null = null;
      const createScriptProcessor =
        AudioContext.prototype.createScriptProcessor;
      AudioContext.prototype.createScriptProcessor = function (
        ...args: Parameters<typeof createScriptProcessor>
      ) {
        processor = createScriptProcessor.apply(this, args);
        return processor;
      };
      const windowState = window as unknown as {
        __setMicSignal: (enabled: boolean) => void;
        __spoken: { text: string; language: string }[];
        __frameCount: number;
      };
      windowState.__frameCount = 0;
      windowState.__setMicSignal = (enabled) => {
        if (!processor?.onaudioprocess) return;
        const sample = new Float32Array(4096).fill(enabled ? 0.25 : 0);
        const frames = enabled ? 10 : 12;
        for (let index = 0; index < frames; index += 1) {
          windowState.__frameCount += 1;
          processor.onaudioprocess({
            inputBuffer: {
              getChannelData: () => sample,
            },
          } as unknown as AudioProcessingEvent);
        }
      };
      windowState.__spoken = [];

      class MockSpeechUtterance extends EventTarget {
        lang = "";
        voice: SpeechSynthesisVoice | null = null;
        rate = 1;
        onstart: ((event: Event) => void) | null = null;
        onend: ((event: Event) => void) | null = null;

        constructor(readonly text: string) {
          super();
        }
      }

      Object.defineProperty(window, "SpeechSynthesisUtterance", {
        configurable: true,
        value: MockSpeechUtterance,
      });
      Object.defineProperty(window.speechSynthesis, "getVoices", {
        configurable: true,
        value: () => [
          {
            name: "Test English",
            lang: "en-US",
            localService: true,
            default: true,
            voiceURI: "Test English",
          },
          {
            name: "Test Bengali",
            lang: "bn-BD",
            localService: true,
            default: false,
            voiceURI: "Test Bengali",
          },
        ],
      });
      Object.defineProperty(window.speechSynthesis, "speak", {
        configurable: true,
        value: (utterance: SpeechSynthesisUtterance) => {
          const mocked = utterance as unknown as MockSpeechUtterance;
          windowState.__spoken.push({
            text: mocked.text,
            language: mocked.lang,
          });
          window.setTimeout(() => {
            mocked.onstart?.(new Event("start"));
            window.setTimeout(() => mocked.onend?.(new Event("end")), 600);
          }, 0);
        },
      });
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            await context.resume();
            return destination.stream;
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
          json: { available: true, ttsAvailable: false },
        });
        return;
      }
      if (url.pathname.endsWith("/api/ai/transcribe")) {
        transcriptionCount += 1;
        await route.fulfill({
          json: {
            text:
              transcriptionCount === 1
                ? "আমার তিন দিন ধরে মাথাব্যথা।"
                : "I have chest discomfort since this morning.",
          },
        });
        return;
      }
      if (url.pathname.endsWith("/api/ai/stream")) {
        const body = route.request().postDataJSON() as {
          question: string;
          sessionStart?: boolean;
        };
        if (!body.sessionStart) submittedQuestions.push(body.question);
        const answer = body.sessionStart
          ? "Hello, I am ready to help."
          : /[\u0980-\u09ff]/u.test(body.question)
            ? "আপনার তথ্য বুঝেছি। আগের প্রতিবেদনটি দেখে বলছি।"
            : "I understand. I can review your authorized records.";
        const language = /[\u0980-\u09ff]/u.test(answer)
          ? "Bangla"
          : "English";
        const events = [
          `data: ${JSON.stringify({
            type: "sentence",
            text: answer,
            language,
            index: 0,
          })}\n\n`,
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
        ];
        await route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          body: events.join(""),
        });
        return;
      }
      await route.fulfill({ json: {} });
    });

    await page.goto("/patient/ai-assistant");
    await page.getByRole("button", { name: "Open voice conversation mode" }).click();
    await page.getByRole("button", { name: /Agree & start voice conversation/i }).click();
    await expect(
      page.locator(".ai-voice-transcript").getByText(
        "Hello, I am ready to help.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as {
              __spoken: { text: string; language: string }[];
            }).__spoken.length,
        ),
      )
      .toBe(1);
    await expect(page.getByText("AI Speaking", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("Listening", { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    const speakAndWaitForReview = async (turn: number) => {
      await page.evaluate(() => {
        (window as unknown as { __setMicSignal: (enabled: boolean) => void })
          .__setMicSignal(true);
      });
      await page.waitForTimeout(700);
      await page.evaluate(() => {
        (window as unknown as { __setMicSignal: (enabled: boolean) => void })
          .__setMicSignal(false);
      });
      await expect.poll(() => transcriptionCount).toBe(turn);
      await expect(page.getByRole("textbox", { name: "Review and edit recognized speech" }))
        .toHaveValue(
          turn === 1
            ? "আমার তিন দিন ধরে মাথাব্যথা।"
            : "I have chest discomfort since this morning.",
          { timeout: 15_000 },
        );
    };

    const assertReviewVisibleAt = async (width: number, height: number) => {
      await page.setViewportSize({ width, height });
      const review = page.locator(".ai-voice-transcript-review");
      const textarea = page.getByRole("textbox", {
        name: "Review and edit recognized speech",
      });
      const send = page.getByRole("button", { name: "Send to assistant" });
      const discard = page.getByRole("button", { name: "Discard" });

      await review.scrollIntoViewIfNeeded();
      await expect(textarea).toBeVisible();
      await expect(send).toBeVisible();
      await expect(discard).toBeVisible();
      await expect(textarea).toBeInViewport();
      await expect(send).toBeInViewport();
      await expect(discard).toBeInViewport();
      if (width <= 900) {
        const targetHeights = await page
          .locator(".ai-voice-dock .button")
          .evaluateAll((buttons) =>
            buttons.map((button) => button.getBoundingClientRect().height),
          );
        expect(targetHeights.every((targetHeight) => targetHeight >= 44)).toBe(
          true,
        );
      }

      const layout = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
    };

    await speakAndWaitForReview(1);
    for (const [width, height] of [
      [1440, 900],
      [1024, 600],
      [320, 568],
      [375, 812],
    ]) {
      await assertReviewVisibleAt(width, height);
    }

    const reviewTextarea = page.getByRole("textbox", {
      name: "Review and edit recognized speech",
    });
    const originalDraft = "আমার তিন দিন ধরে মাথাব্যথা।";
    const longDraft = "Synthetic recognized speech remains editable. ".repeat(30);
    await reviewTextarea.fill(longDraft);
    await expect(reviewTextarea).toHaveValue(longDraft);
    await reviewTextarea.fill(originalDraft);
    await page.getByRole("button", { name: "Send to assistant" }).click();
    await expect(
      page.locator(".ai-voice-transcript").getByText(
        "আপনার তথ্য বুঝেছি। আগের প্রতিবেদনটি দেখে বলছি।",
      ),
    ).toBeVisible();
    await expect(page.getByText("AI Speaking", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("Listening", { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    await speakAndWaitForReview(2);
    await page.getByRole("button", { name: "Send to assistant" }).click();
    await expect(
      page.locator(".ai-voice-transcript").getByText(
        "I understand. I can review your authorized records.",
      ),
    ).toBeVisible();
    await expect(page.getByText("AI Speaking", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("Listening", { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    expect(transcriptionCount).toBe(2);
    expect(submittedQuestions).toEqual([
      "আমার তিন দিন ধরে মাথাব্যথা।",
      "I have chest discomfort since this morning.",
    ]);
    const spokenMessages = await page.evaluate(
      () =>
        (window as unknown as {
          __spoken: { text: string; language: string }[];
        }).__spoken,
    );
    expect(
      spokenMessages
        .filter((message) => message.language === "bn-BD")
        .map((message) => message.text)
        .join(" "),
    ).toBe("আপনার তথ্য বুঝেছি। আগের প্রতিবেদনটি দেখে বলছি।");
    expect(
      spokenMessages
        .filter((message) => message.language === "en-US")
        .map((message) => message.text)
        .join(" "),
    ).toBe("Hello, I am ready to help. I understand. I can review your authorized records.");

    await speakAndWaitForReview(3);
    await page.getByRole("button", { name: "Discard" }).click();
    await expect(
      page.getByRole("textbox", { name: "Review and edit recognized speech" }),
    ).toHaveCount(0);
    await expect(page.getByText("Listening", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    expect(transcriptionCount).toBe(3);
    expect(submittedQuestions).toEqual([
      "আমার তিন দিন ধরে মাথাব্যথা।",
      "I have chest discomfort since this morning.",
    ]);
    await page.getByRole("button", { name: "End voice conversation" }).click();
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
                answer: "Hello!",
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
    await page.getByRole("button", { name: "Open voice conversation mode" }).click();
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
