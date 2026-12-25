import { expect, test } from "@playwright/test";

const syntheticPatient = {
  _id: "patient-text-test",
  name: "Synthetic Text Patient",
  role: "PATIENT",
  shebamedId: "SM-P-TEXT01",
  phoneE164: "+8801700000001",
  professionalStatus: null,
  status: "ACTIVE",
  createdAt: "2026-01-01T00:00:00.000Z",
};

test("keeps text chat available and matches answers to the patient's message language", async ({
  page,
}) => {
  const errors: string[] = [];
  const requests: Array<{
    question: string;
    language: string;
    history: Array<{ role: string; text: string }>;
    mode?: string;
    sessionStart?: boolean;
  }> = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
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
        json: {
          available: true,
          ttsAvailable: true,
          ttsLanguages: { English: true, Bangla: true },
        },
      });
      return;
    }
    if (url.pathname.endsWith("/api/medical-graph")) {
      await route.fulfill({
        json: {
          nodes: [],
          edges: [],
          sources: [],
          nextOffset: null,
          truncated: false,
        },
      });
      return;
    }
    if (url.pathname.endsWith("/api/ai/stream")) {
      const body = route.request().postDataJSON() as (typeof requests)[number];
      requests.push(body);
      const answer =
        body.language === "Bangla"
          ? "প্রশ্নটি বুঝেছি। লক্ষণ গুরুতর হলে জরুরি চিকিৎসা নিন।"
          : "I understand. Seek urgent care if the symptom becomes severe.";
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
              intent: "HEALTH_INFO",
              pendingDocuments: 0,
              usedModel: true,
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
    page.getByRole("button", { name: "Open voice conversation mode" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start voice conversation" }),
  ).toHaveCount(0);
  await expect(page.locator(".chat-input-actions button")).toHaveCount(1);

  const composer = page.getByRole("textbox", {
    name: "Ask a question about your medical history",
  });
  await composer.fill("Amar matha betha kortese, ki korbo?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(
    page.getByText("প্রশ্নটি বুঝেছি। লক্ষণ গুরুতর হলে জরুরি চিকিৎসা নিন।"),
  ).toBeVisible();

  await composer.fill("আর কী লক্ষণ হলে দ্রুত সাহায্য নেব?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(
    page.locator(".chat-thread .chat-message.assistant"),
  ).toHaveCount(2);

  await page.getByRole("tab", { name: "Knowledge Graph" }).click();
  await expect(
    page.getByRole("heading", {
      name: "No verified graph data is available yet",
    }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "AI Assistant" }).click();
  await expect(
    page.locator(".chat-thread .chat-message.assistant"),
  ).toHaveCount(2);

  await composer.fill("What if the pain gets worse?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(
    page.getByText("I understand. Seek urgent care if the symptom becomes severe."),
  ).toBeVisible();

  expect(requests.map(({ language }) => language)).toEqual([
    "Bangla",
    "Bangla",
    "English",
  ]);
  expect(requests[1].history).toHaveLength(2);
  expect(
    requests.every(
      ({ mode, sessionStart }) =>
        mode === "standard" && sessionStart === false,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
