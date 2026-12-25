import { expect, test } from "@playwright/test";

const id = "65a000000000000000000125";

const patient = { _id: id, role: "PATIENT", name: "Synthetic Patient" };

async function mockAuth(page: import("@playwright/test").Page) {
  await page.route(
    (url) => url.pathname === "/api/auth/me",
    (route) => route.fulfill({ json: { user: patient } }),
  );
}

test.use({
  permissions: ["camera"],
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  },
});

test("opens the camera only on click, captures, reviews and uploads", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    const recorded: {
      calls: number;
      streams: MediaStream[];
    } = { calls: 0, streams: [] };
    (window as unknown as { __camera: typeof recorded }).__camera = recorded;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      recorded.calls++;
      const stream = await original(constraints);
      recorded.streams.push(stream);
      return stream;
    };
  });
  await mockAuth(page);
  const uploads: { filename: string; body: Buffer | null }[] = [];
  await page.route(
    (url) => url.pathname === "/api/records/upload",
    async (route) => {
      const request = route.request();
      const data = request.postData() ?? "";
      const match = /filename="([^"]+)"/.exec(data);
      uploads.push({
        filename: match?.[1] ?? "",
        body: request.postDataBuffer(),
      });
      await route.fulfill({ status: 201, json: { id } });
    },
  );
  await page.route(
    (url) => url.pathname === "/api/records/" + id,
    (route) =>
      route.fulfill({
        json: {
          worker: { online: true },
          record: {
            _id: id,
            title: "Scanned document",
            status: "QUEUED",
            verification: "UNREVIEWED",
            category: "UNKNOWN",
          },
        },
      }),
  );
  await page.goto("/patient/records/upload");
  await expect(page.getByRole("button", { name: "Open Camera" })).toBeVisible();
  await expect(page.locator(".dropzone")).toBeVisible();
  await expect(page.getByText(/By uploading or scanning, you consent/i)).toHaveCount(0);
  await expect(
    page.getByText(/Scan a prescription, test report or discharge summary/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Upload & process" }),
  ).toBeVisible();
  const camera = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __camera: { calls: number; streams: MediaStream[] };
          }
        ).__camera,
    );
  expect((await camera()).calls).toBe(0);
  if (test.info().project.name === "mobile") {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(
      await page.evaluate(() => window.innerWidth),
    );
  }
  await page.getByRole("button", { name: "Open Camera" }).click();
  expect((await camera()).calls).toBe(1);
  const scanDialog = page.getByRole("dialog", { name: "Scan document" });
  const reviewDialog = page.getByRole("dialog", { name: "Review photo" });
  await expect(scanDialog).toBeVisible();
  await expect
    .poll(() =>
      scanDialog
        .locator("video")
        .evaluate((v: HTMLVideoElement) => v.videoWidth),
    )
    .toBeGreaterThan(0);
  await scanDialog.getByRole("button", { name: "Take photo" }).click();
  await expect(reviewDialog).toBeVisible();
  await reviewDialog.getByRole("button", { name: "Retake" }).click();
  await expect
    .poll(() =>
      scanDialog
        .locator("video")
        .evaluate((v: HTMLVideoElement) => v.videoWidth),
    )
    .toBeGreaterThan(0);
  await scanDialog.getByRole("button", { name: "Take photo" }).click();
  await reviewDialog.getByRole("button", { name: "Use Photo" }).click();
  await expect(page).toHaveURL(new RegExp("/patient/records/" + id + "$"));
  expect(uploads).toHaveLength(1);
  expect(uploads[0].filename).toMatch(/scan-\d{8}-\d{6}\.jpg/);
  expect(uploads[0].body).not.toBeNull();
  expect(
    uploads[0].body!.findIndex(
      (byte, index, buffer) =>
        byte === 0xff && buffer[index + 1] === 0xd8,
    ),
  ).toBeGreaterThanOrEqual(0);
  const tracksEnded = await page.evaluate(() =>
    (
      window as unknown as { __camera: { streams: MediaStream[] } }
    ).__camera.streams.every((stream) =>
      stream.getTracks().every((track) => track.readyState === "ended"),
    ),
  );
  expect(tracksEnded).toBe(true);
});

test("shows a denial message with a camera-app fallback", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("denied", "NotAllowedError"));
  });
  await mockAuth(page);
  await page.goto("/patient/records/upload");
  await page.getByRole("button", { name: "Open Camera" }).click();
  await expect(
    page.getByText(/Camera permission was denied/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Use camera app" }),
  ).toBeVisible();
  await page
    .locator(".camera-message")
    .getByRole("button", { name: "Close" })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Scan document" }),
  ).toHaveCount(0);
});

test("stops a stream that resolves after the dialog was closed", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    const streams: MediaStream[] = [];
    (window as unknown as { __streams: MediaStream[] }).__streams = streams;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await original(constraints);
      await new Promise((resolve) => setTimeout(resolve, 500));
      streams.push(stream);
      return stream;
    };
  });
  await mockAuth(page);
  await page.goto("/patient/records/upload");
  await page.getByRole("button", { name: "Open Camera" }).click();
  await page
    .getByRole("dialog", { name: "Scan document" })
    .getByRole("button", { name: "Close" })
    .first()
    .click();
  await page.waitForTimeout(1200);
  const states = await page.evaluate(() =>
    (window as unknown as { __streams: MediaStream[] }).__streams.map(
      (stream) => stream.getTracks().map((track) => track.readyState),
    ),
  );
  expect(states.length).toBeGreaterThan(0);
  for (const tracks of states)
    expect(tracks.every((state) => state === "ended")).toBe(true);
});

test("shows an unsupported message when mediaDevices is missing", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: undefined,
      configurable: true,
    });
  });
  await mockAuth(page);
  await page.goto("/patient/records/upload");
  await page.getByRole("button", { name: "Open Camera" }).click();
  await expect(
    page.getByText(/secure \(HTTPS\) connection/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Use camera app" }),
  ).toBeVisible();
});

test("renders confidence chips, timing and provenance on the review page", async ({
  page,
}) => {
  await mockAuth(page);
  const extracted = {
    title: "Synthetic prescription",
    category: "PRESCRIPTION",
    reportDate: "2026-12-01",
    laboratory: null,
    hospital: null,
    observations: [],
    medications: [],
    diagnoses: [],
    prescription: {
      prescriber: "Dr Synthetic",
      advice: "Rest and fluids",
      unreadable: 0,
      medicines: [
        {
          name: "Tab. Napa",
          strength: "500 mg",
          dosage: "1 tab",
          frequency: "+141",
          duration: "5 days",
          instructions: "after meal",
          timing: null,
          confidence: {
            name: "HIGH",
            strength: "HIGH",
            dosage: "MEDIUM",
            frequency: "LOW",
            duration: "HIGH",
            instructions: "MEDIUM",
          },
          sourceText: "Tab. Napa 500 mg",
          page: 1,
          review: "NEEDS_REVIEW",
        },
        {
          name: "Cap. Amoxil",
          strength: "250 mg",
          dosage: "1 cap",
          frequency: "1+0+1",
          duration: "7 days",
          instructions: null,
          timing: { morning: "1", afternoon: "0", night: "1" },
          confidence: null,
          sourceText: "Cap. Amoxil 250 mg",
          page: 1,
          review: "READ_FROM_DOCUMENT",
        },
      ],
    },
  };
  await page.route(
    (url) => url.pathname === "/api/records/" + id,
    (route) =>
      route.fulfill({
        json: {
          worker: { online: true },
          record: {
            _id: id,
            title: "Synthetic prescription",
            category: "PRESCRIPTION",
            createdAt: "2026-12-01T00:00:00.000Z",
            status: "NEEDS_REVIEW",
            extractionState: "AI_COMPLETED",
            verification: "AI_EXTRACTED",
            extracted,
            pageCount: 1,
            pageTexts: [
              { text: "Tab. Napa 500 mg", page: 1, method: "IMAGE_OCR", confidence: 80 },
            ],
            aiUsage: {
              calls: 1,
              promptTokens: 900,
              completionTokens: 1200,
              model: "openai/gpt-oss-20b",
              cacheHit: false,
            },
            processingMs: 3200,
            contentHash: "0123456789abcdef0123456789abcdef",
          },
        },
      }),
  );
  await page.goto("/patient/records/" + id);
  await expect(page.getByText("AI interpreted")).toBeVisible();
  await expect(
    page.locator(".provenance-chip.active"),
  ).toHaveText("AI interpreted");
  await expect(page.locator(".confidence-chip.low")).toHaveText("Low");
  await expect(
    page.locator(".confidence-chip.high").first(),
  ).toHaveText("High");
  await expect(page.getByText("after meal")).toBeVisible();
  await expect(page.getByText("Advice:")).toBeVisible();
  await expect(page.locator(".timing-chip")).toHaveText([
    /Morning 1/,
    /Afternoon 0/,
    /Night 1/,
  ]);
  await page.getByRole("tab", { name: "Details" }).click();
  await expect(page.getByText("3.2 s")).toBeVisible();
  await expect(page.getByText("Tesseract (on our server)")).toBeVisible();
  await expect(page.getByText("openai/gpt-oss-20b")).toBeVisible();
  await expect(page.getByText(/1 call\(s\) · 2100 tokens/)).toBeVisible();
  await expect(page.getByText(/01234567…cdef/)).toBeVisible();
});
