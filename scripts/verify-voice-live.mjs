import { chromium } from "@playwright/test";

const BASE = process.env.TEST_BASE_URL || "http://localhost:3000";
const DEMO_PHONE = "01700000001";
const DEMO_PASSWORD = process.env.DEMO_PASSWORD;

if (!DEMO_PASSWORD) {
  throw new Error("DEMO_PASSWORD is required in environment (.env.local)");
}

async function run() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const failedNetwork = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    const url = res.url();
    if (res.status() >= 500 && !url.includes("/api/ai/transcribe")) {
      failedNetwork.push(`${res.status()} ${url}`);
    }
  });

  // 1. Login via real UI with seeded Demo Rahim Ahmed
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.locator('input[name="phone"]').fill(DEMO_PHONE);
  await page.locator('input[name="password"]').fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/patient\/dashboard/, { timeout: 20_000 });
  console.log("[1] Logged in as Demo Rahim Ahmed ->", page.url());

  // 2. Navigate to real AI Medical Assistant page
  await page.goto(`${BASE}/patient/ai-assistant`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Start voice conversation" }).waitFor({ state: "visible" });

  // 3. Check real /api/ai/voice-status & /api/ai/transcribe privacy gate
  const voiceStatus = await page.evaluate(async () => {
    const res = await fetch("/api/ai/voice-status");
    return { status: res.status, body: await res.json() };
  });
  console.log("[2] Live /api/ai/voice-status:", JSON.stringify(voiceStatus));
  if (voiceStatus.status !== 200 || voiceStatus.body.available !== false) {
    throw new Error(`Expected voice-status available:false by default, got ${JSON.stringify(voiceStatus)}`);
  }

  const transcribeRes = await context.request.post(`${BASE}/api/ai/transcribe`, {
    headers: { origin: new URL(BASE).origin },
    multipart: {
      audio: {
        name: "test.wav",
        mimeType: "audio/wav",
        buffer: Buffer.alloc(64),
      },
      consent: "true",
    },
  });
  const transcribeGateStatus = {
    status: transcribeRes.status(),
    body: await transcribeRes.json(),
  };
  console.log("[3] Live /api/ai/transcribe privacy gate:", JSON.stringify(transcribeGateStatus));
  if (transcribeGateStatus.status !== 503) {
    throw new Error(`Expected 503 privacy gate on /api/ai/transcribe, got ${transcribeGateStatus.status}`);
  }

  // 4. Open Voice Mode -> verify real greeting arrives from /api/ai/stream
  await page.getByRole("button", { name: "Start voice conversation" }).click();
  await page.getByRole("region", { name: "Real-time voice medical conversation" }).waitFor({ state: "visible" });
  await page.getByText(/Welcome to ShebaMed/i).waitFor({ state: "visible", timeout: 15_000 });
  console.log("[4] Voice conversation mode opened & live greeting rendered");

  // 5. Switch to text chat preserving context
  await page.getByRole("button", { name: "Switch to text chat" }).click();
  await page.getByText(/Welcome to ShebaMed/i).waitFor({ state: "visible" });
  console.log("[5] Switched from Voice Mode to Text Chat with context preserved");

  // 6. Multi-turn symptom interview via real Groq LLM & patient context
  const input = page.getByRole("textbox", { name: "Ask a question about your medical history" });
  const sendBtn = page.getByRole("button", { name: "Send question" });

  await input.fill("I have had headaches for three days.");
  await sendBtn.click();
  await page.locator(".chat-message.assistant").nth(1).waitFor({ state: "visible", timeout: 30_000 });
  const turn1 = await page.locator(".chat-message.assistant").nth(1).locator("p.assistant-answer").innerText();
  console.log("[6] Symptom Turn 1 response:", turn1);

  await input.fill("Mostly on the right side, mild to moderate.");
  await sendBtn.click();
  await page.locator(".chat-message.assistant").nth(2).waitFor({ state: "visible", timeout: 30_000 });
  const turn2 = await page.locator(".chat-message.assistant").nth(2).locator("p.assistant-answer").innerText();
  console.log("[7] Symptom Turn 2 response:", turn2);

  // 7. Medical history & citations retrieval (confirmed 2026 records + unconfirmed HbA1c boundary)
  await input.fill("Have I done an HbA1c test before?");
  await sendBtn.click();
  await page.locator(".chat-message.assistant").nth(3).waitFor({ state: "visible", timeout: 30_000 });
  const hba1cMsg = page.locator(".chat-message.assistant").nth(3);
  const hba1cText = await hba1cMsg.locator("p.assistant-answer").innerText();
  console.log("[8a] Unreviewed HbA1c boundary:", hba1cText);

  await input.fill("Show me my 2026 clinical encounter record.");
  await sendBtn.click();
  await page.locator(".chat-message.assistant").nth(4).waitFor({ state: "visible", timeout: 30_000 });
  const encounterMsg = page.locator(".chat-message.assistant").nth(4);
  const encounterText = await encounterMsg.locator("p.assistant-answer").innerText();
  const encounterCitations = await encounterMsg.locator(".citation").count();
  console.log("[8b] Confirmed encounter retrieval:", encounterText, "| Citations:", encounterCitations);
  if (encounterCitations < 1) {
    throw new Error("Expected at least 1 citation for confirmed 2026 clinical encounter");
  }

  // 8. Bangla symptom interaction
  await input.fill("আমার তিন দিন ধরে মাথাব্যথা এবং একটু বমি ভাব আছে।");
  await sendBtn.click();
  await page.locator(".chat-message.assistant").nth(5).waitFor({ state: "visible", timeout: 30_000 });
  const bnText = await page.locator(".chat-message.assistant").nth(5).locator("p.assistant-answer").innerText();
  console.log("[9] Bangla symptom response:", bnText);

  // 9. Emergency symptom detection
  await input.fill("I suddenly have severe chest pain and difficulty breathing.");
  await sendBtn.click();
  await page.locator(".chat-message.assistant").nth(6).waitFor({ state: "visible", timeout: 15_000 });
  const emergencyText = await page.locator(".chat-message.assistant").nth(6).locator("p.assistant-answer").innerText();
  console.log("[10] Emergency response:", emergencyText);
  if (!/999|emergency/i.test(emergencyText)) {
    throw new Error(`Expected emergency 999 guidance, got: ${emergencyText}`);
  }

  // 10. Responsive layout check on mobile & desktop
  for (const width of [360, 768, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    if (overflow.scrollWidth > overflow.clientWidth) {
      throw new Error(`Horizontal overflow at width ${width}: ${JSON.stringify(overflow)}`);
    }
  }
  console.log("[11] Responsive layout verified (360, 768, 1366) with zero overflow");

  if (consoleErrors.length || pageErrors.length || failedNetwork.length) {
    throw new Error(
      `Runtime errors detected: console=${JSON.stringify(consoleErrors)} page=${JSON.stringify(pageErrors)} net=${JSON.stringify(failedNetwork)}`,
    );
  }
  console.log("[12] Zero console errors, zero page errors, zero 5xx errors!");
  await browser.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
