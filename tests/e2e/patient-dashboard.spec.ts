import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const timezone = "Asia/Dhaka";
const dateParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).formatToParts(new Date());
const dateValues = Object.fromEntries(dateParts.map((part) => [part.type, part.value]));
const today = `${dateValues.year}-${dateValues.month}-${dateValues.day}`;
const previous = new Date(`${today}T00:00:00Z`);
previous.setUTCDate(previous.getUTCDate() - 1);
const yesterday = previous.toISOString().slice(0, 10);
const now = new Date().toISOString();
const patientId = "507f1f77bcf86cd799439011";
const screenshotDirectory = resolve("test-results", "patient-dashboard");

const health = {
  timezone,
  today,
  bloodPressure: { systolic: 137, diastolic: 88, measuredAt: now },
  restingPulse: { value: 78, measuredAt: now },
  sleep: { value: 6.5, measuredAt: now },
  steps: { value: 3000, measuredAt: now },
  heightCm: 170,
  heightMeasuredAt: now,
  weightKg: 85,
  weightMeasuredAt: now,
  bmi: 85 / (1.7 * 1.7),
  weightHistory: [
    { date: yesterday, weightKg: 86 },
    { date: today, weightKg: 85 },
  ],
  weightChange: { kilograms: -1, from: yesterday, to: today },
  lastMeasuredAt: now,
  recentMeasurements: [],
};

function scheduledDose(
  id: string,
  name: string,
  scheduledTime: string,
  status: "TAKEN" | "PENDING",
  displayStatus: "TAKEN" | "MISSED" | "UPCOMING",
) {
  return {
    id,
    planId: "plan-1",
    planName: "Daily medicines",
    medicineId: id,
    name,
    strength: "5 mg",
    dosage: "1 tablet",
    route: "Oral",
    instructions: "",
    scheduledDate: today,
    scheduledTime,
    scheduledAt: new Date(`${today}T${scheduledTime}:00+06:00`).toISOString(),
    timezone,
    status,
    displayStatus,
    statusSource: null,
    recordedAt: null,
    takenAt: null,
    notes: "Keep dose note",
    snoozedUntil: null,
    snoozeCount: 0,
    prn: false,
    verification: "PATIENT_ENTERED",
  };
}

async function installDashboardMocks(page: Page) {
  const medicationDoses = [
    scheduledDose("dose-a", "Medicine A", "07:00", "TAKEN", "TAKEN"),
    scheduledDose("dose-b", "Medicine B", "08:00", "TAKEN", "TAKEN"),
    scheduledDose("dose-c", "Medicine C", "11:00", "PENDING", "MISSED"),
    scheduledDose("dose-d", "Medicine D", "20:00", "PENDING", "UPCOMING"),
  ];
  const currentHealth = structuredClone(health);
  let savedMeasurement: Record<string, unknown> | null = null;
  let savedDose: Record<string, unknown> | null = null;

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\//, "");
    const method = request.method();
    const send = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    if (path === "auth/me")
      return send({
        user: {
          _id: patientId,
          name: "Samira Example",
          role: "PATIENT",
          shebamedId: "SM-P-SYNTHETIC",
          phoneE164: "+8801700000000",
          professionalStatus: null,
          status: "ACTIVE",
          createdAt: now,
        },
        profile: null,
      });
    if (path === "records") return send({ records: [], worker: { online: true } });
    if (path === "access") return send({ requests: [], grants: [] });
    if (path === "health/summary") return send(currentHealth);
    if (path === "health/logs" && method === "POST") {
      savedMeasurement = request.postDataJSON() as Record<string, unknown>;
      const measuredAt = String(savedMeasurement.measuredAt);
      if (typeof savedMeasurement.steps === "number")
        currentHealth.steps = { value: savedMeasurement.steps, measuredAt };
      if (typeof savedMeasurement.systolic === "number" && typeof savedMeasurement.diastolic === "number")
        currentHealth.bloodPressure = {
          systolic: savedMeasurement.systolic,
          diastolic: savedMeasurement.diastolic,
          measuredAt,
        };
      currentHealth.lastMeasuredAt = measuredAt;
      return send({ id: "synthetic-log", version: 1 }, 201);
    }
    if (path === "medadhere/schedule") {
      return send({ date: today, today, timezone, doses: medicationDoses, prn: [] });
    }
    if (path.startsWith("medadhere/doses/") && path.endsWith("/status") && method === "POST") {
      savedDose = request.postDataJSON() as Record<string, unknown>;
      const id = path.split("/")[2];
      const dose = medicationDoses.find((item) => item.id === id);
      if (dose) {
        dose.status = savedDose.status as "TAKEN" | "PENDING";
        dose.displayStatus = savedDose.status === "TAKEN" ? "TAKEN" : "MISSED";
      }
      return send({ ok: true });
    }
    if (path === "medadhere/notifications") return send({ notifications: [], unreadCount: 0 });
    return send({ ok: true });
  });

  return {
    getSavedMeasurement: () => savedMeasurement,
    getSavedDose: () => savedDose,
  };
}

test("patient dashboard loads measurements, logs health and updates a dose", async ({ page }) => {
  await mkdir(screenshotDirectory, { recursive: true });
  if ((page.viewportSize()?.width ?? 0) >= 768)
    await page.setViewportSize({ width: 1440, height: 900 });
  const screenshotType = (page.viewportSize()?.width ?? 0) >= 768 ? "desktop" : "mobile";
  const runtimeErrors: string[] = [];
  const consoleErrors: string[] = [];
  const apiFailures: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("response", (response) => {
    if (response.url().includes("/api/") && response.status() >= 400)
      apiFailures.push(`${response.status()} ${response.url()}`);
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (document.documentElement.dataset.clipboardFail === "true")
            throw new Error("Clipboard permission denied.");
          document.documentElement.dataset.copiedId = text;
        },
      },
    });
  });
  const mocks = await installDashboardMocks(page);
  const assetResponse = page.waitForResponse((response) =>
    response.url().includes("ShebaMed-natural"),
  );
  await page.goto("/patient/dashboard");
  const asset = await assetResponse;

  await expect(page.getByRole("heading", { name: "Welcome back, Samira." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recent records" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "A question about your history?" })).toHaveCount(0);
  const patientIdCard = page.getByRole("group", { name: "ShebaMed ID" });
  await expect(patientIdCard).toContainText("Samira Example");
  await expect(patientIdCard).toContainText("SM-P-SYNTHETIC");
  await expect(page.getByText(patientId, { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Copy ShebaMed ID" }).click();
  await expect(page.getByRole("status").filter({ hasText: "ID copied" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-copied-id", "SM-P-SYNTHETIC");
  await page.locator("html").evaluate((root) => {
    root.dataset.clipboardFail = "true";
  });
  await page.getByRole("button", { name: "Copy ShebaMed ID" }).click();
  await expect(page.getByText("Unable to copy ID. Please try again.", { exact: true })).toBeVisible();
  await expect(page.getByText("ID copied", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("group", { name: "ShebaMed ID" })).toContainText("SM-P-SYNTHETIC");
  await expect(page.getByText(patientId, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Health overview" })).toBeVisible();
  const healthIllustration = page.getByRole("img", { name: "Human anatomy health illustration" });
  await expect(healthIllustration).toBeVisible();
  await expect
    .poll(() =>
      healthIllustration.evaluate(
        (image) =>
          image instanceof HTMLImageElement &&
          image.complete &&
          image.naturalWidth > 0 &&
          image.naturalHeight > 0,
      ),
    )
    .toBe(true);
  await expect(page.getByText("137/88", { exact: false })).toBeVisible();
  await expect(page.getByText("2 of 4 doses marked taken")).toBeVisible();
  await expect(page.locator('[aria-labelledby="weight-bmi-title"]').getByText("29.4", { exact: false })).toBeVisible();
  expect(asset.status()).toBe(200);
  expect(asset.headers()["content-type"]).toContain("image/svg+xml");

  await page.getByRole("button", { name: /Update dose status: Medicine C/ }).click();
  await page.getByRole("button", { name: "Mark as taken" }).click();
  await expect(page.getByText("3 of 4 doses marked taken")).toBeVisible();
  expect(mocks.getSavedDose()).toEqual({ status: "TAKEN", notes: "Keep dose note" });
  await page.reload();
  await expect(page.getByText("3 of 4 doses marked taken")).toBeVisible();

  await page.getByRole("button", { name: "Log health" }).click();
  await expect(page.getByRole("dialog", { name: "Log health" })).toBeVisible();
  await page.screenshot({
    path: resolve(screenshotDirectory, `health-log-${screenshotType}.png`),
  });
  await page.getByLabel(/Systolic/).fill("120");
  await page.getByRole("button", { name: "Save measurements" }).click();
  await expect(page.getByText("Enter both blood pressure values.", { exact: true })).toBeVisible();
  await page.screenshot({
    path: resolve(screenshotDirectory, `health-log-validation-${screenshotType}.png`),
  });
  await page.getByLabel(/Diastolic/).fill("80");
  await page.locator('input[type="number"]').nth(4).fill("0");
  await page.getByRole("button", { name: "Save measurements" }).click();
  await expect(page.getByRole("dialog", { name: "Log health" })).toBeHidden();
  expect(mocks.getSavedMeasurement()).toMatchObject({
    systolic: 120,
    diastolic: 80,
    steps: 0,
    timezone,
  });
  await expect(page.locator('[aria-labelledby="health-overview-title"]').getByText("0", { exact: true })).toBeVisible();
  await page.screenshot({
    path: resolve(screenshotDirectory, `dashboard-${screenshotType}.png`),
    fullPage: true,
  });
  expect(runtimeErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(apiFailures).toEqual([]);
});

test("patient dashboard fits target breakpoints without horizontal overflow", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "Viewport matrix runs in the desktop browser context.");
  await mkdir(screenshotDirectory, { recursive: true });
  const runtimeErrors: string[] = [];
  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  const apiFailures: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("requestfailed", (request) => {
    const errorText = request.failure()?.errorText;
    if (errorText !== "net::ERR_ABORTED")
      failedRequests.push(`${request.method()} ${request.url()} (${errorText})`);
  });
  page.on("response", (response) => {
    if (response.url().includes("/api/") && response.status() >= 400)
      apiFailures.push(`${response.status()} ${response.url()}`);
  });
  await installDashboardMocks(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/patient/dashboard");
  await expect(page.getByRole("group", { name: "ShebaMed ID" })).toContainText("SM-P-SYNTHETIC");
  await expect(page.locator('[aria-labelledby="weight-bmi-title"]')).toBeVisible();
  await expect(page.getByText("137/88", { exact: false })).toBeVisible();
  await expect(page.getByText("2 of 4 doses marked taken")).toBeVisible();
  await page.waitForLoadState("networkidle");

  const viewports = [
    { width: 1920, height: 1080 },
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
    { width: 1024, height: 768 },
    { width: 768, height: 1024 },
    { width: 414, height: 896 },
    { width: 390, height: 844 },
    { width: 375, height: 812 },
    { width: 360, height: 800 },
    { width: 320, height: 568 },
  ];
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    const dimensions = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      devicePixelRatio: window.devicePixelRatio,
      summaryBottom: document.querySelector(".stat-grid")?.getBoundingClientRect().bottom ?? Infinity,
      illustration: (() => {
        const image = document.querySelector(
          'img[alt="Human anatomy health illustration"]',
        );
        const frame = image?.parentElement;
        if (!frame || !image) return null;
        const frameRect = frame.getBoundingClientRect();
        const imageRect = image.getBoundingClientRect();
        return {
          contained:
            imageRect.left >= frameRect.left - 1 &&
            imageRect.top >= frameRect.top - 1 &&
            imageRect.right <= frameRect.right + 1 &&
            imageRect.bottom <= frameRect.bottom + 1,
          objectFit: getComputedStyle(image).objectFit,
        };
      })(),
    }));
    if ([1920, 1440, 1366, 390].includes(viewport.width)) {
      await page.screenshot({
        path: resolve(screenshotDirectory, `dashboard-${viewport.width}x${viewport.height}.png`),
      });
    }
    expect(dimensions.documentWidth, `horizontal overflow at ${viewport.width}px`).toBeLessThanOrEqual(dimensions.viewportWidth);
    expect(dimensions.illustration, `illustration is missing at ${viewport.width}px`).not.toBeNull();
    expect(dimensions.illustration?.contained, `illustration is clipped at ${viewport.width}px`).toBe(true);
    expect(dimensions.illustration?.objectFit).toBe("contain");
    if (viewport.width >= 1366)
      expect(dimensions.summaryBottom, `summary cards below ${viewport.height}px viewport`).toBeLessThanOrEqual(viewport.height);
    expect(dimensions.devicePixelRatio, `browser zoom at ${viewport.width}px`).toBe(1);
  }
  expect(runtimeErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(failedRequests).toEqual([]);
  expect(apiFailures).toEqual([]);
});

test("short desktop layout keeps the no-medicine state compact", async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, "Compact empty state runs in the desktop browser context.");
  await installDashboardMocks(page);
  await page.route("**/api/medadhere/schedule*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ date: today, today, timezone, doses: [], prn: [] }),
    }),
  );
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/patient/dashboard");

  const medicines = page.locator('[aria-labelledby="today-medicines-title"]');
  await expect(medicines.getByText("No medicines scheduled today")).toBeVisible();
  await expect(medicines.getByRole("link", { name: "Manage medicines" })).toHaveAttribute(
    "href",
    "/patient/medications",
  );
  const layout = await page.evaluate(() => ({
    summaryBottom: document.querySelector(".stat-grid")?.getBoundingClientRect().bottom ?? Infinity,
    documentWidth: document.documentElement.scrollWidth,
  }));
  const emptyStateHeight = await medicines
    .getByRole("link", { name: "Manage medicines" })
    .evaluate((link) => link.parentElement?.getBoundingClientRect().height ?? Infinity);
  expect(emptyStateHeight).toBeLessThan(200);
  expect(layout.summaryBottom).toBeLessThanOrEqual(768);
  expect(layout.documentWidth).toBeLessThanOrEqual(1366);
});

test("patient dashboard fits a mobile viewport and opens the dose sheet", async ({ page }) => {
  await mkdir(screenshotDirectory, { recursive: true });
  await installDashboardMocks(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/patient/dashboard");

  await expect(page.getByRole("heading", { name: "Today’s medicines" })).toBeVisible();
  await page.getByRole("button", { name: /Update dose status: Medicine C/ }).click();
  await expect(page.getByRole("dialog", { name: "Update dose status" })).toBeVisible();
  await page.screenshot({ path: resolve(screenshotDirectory, "medication-mobile-sheet.png"), fullPage: true });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
});
