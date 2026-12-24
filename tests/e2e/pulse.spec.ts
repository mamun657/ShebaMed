import { expect, test } from "@playwright/test";

test("pulse monitoring rejects denied camera access and stays responsive", async ({
  page,
}) => {
  const user = {
    _id: "000000000000000000000001",
    name: "Pulse Patient",
    phoneE164: "+8801700000000",
    shebamedId: "SYNTH-PATIENT",
    role: "PATIENT",
    status: "ACTIVE",
    professionalStatus: null,
    phoneOwnership: "UNVERIFIED",
    createdAt: new Date().toISOString(),
    profilePictureUpdatedAt: null,
  };

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ user, profile: null }),
      });
    if (url.pathname === "/api/pulse/measurements")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ measurements: [] }),
      });
    return route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "Unexpected API request in isolated UI test" }),
    });
  });
  await page.addInitScript(() => {
    if (!navigator.mediaDevices) return;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: () =>
        Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
    });
  });

  await page.goto("/patient/pulse");
  await expect(
    page.getByRole("heading", { name: "Pulse monitoring", level: 1 }),
  ).toBeVisible();
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("No saved measurements yet")).toBeVisible();
  await expect(page.getByText("76 BPM")).toHaveCount(0);

  await page.getByRole("tab", { name: "Measure" }).click();
  await page.getByRole("button", { name: "Start measurement" }).click();
  await expect(page.getByRole("heading", { name: "Device preparation" })).toBeVisible();
  await expect(page.getByText("Not requested")).toBeVisible();
  await page.getByRole("button", { name: "Start measurement" }).click();
  await expect(
    page.getByRole("tabpanel", { name: "Measure" }).getByRole("alert"),
  ).toContainText(
    "Camera permission was denied",
  );
  await expect(page.getByText(/DEMO RESULT|synthetic example/i)).toHaveCount(0);
});

test("pulse monitoring rejects unsupported torch and stops tracks cleanly", async ({
  page,
}) => {
  const user = {
    _id: "000000000000000000000001",
    name: "Pulse Patient",
    phoneE164: "+8801700000000",
    shebamedId: "SYNTH-PATIENT",
    role: "PATIENT",
    status: "ACTIVE",
    professionalStatus: null,
    phoneOwnership: "UNVERIFIED",
    createdAt: new Date().toISOString(),
    profilePictureUpdatedAt: null,
  };

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ user, profile: null }),
      });
    if (url.pathname === "/api/pulse/measurements")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ measurements: [] }),
      });
    return route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "Unexpected API request in isolated UI test" }),
    });
  });

  await page.addInitScript(() => {
    (window as unknown as { __stoppedTracks: number }).__stoppedTracks = 0;
    const fakeTrack = {
      kind: "video",
      label: "",
      readyState: "live",
      stop() {
        (window as unknown as { __stoppedTracks: number }).__stoppedTracks += 1;
      },
      getSettings: () => ({ facingMode: "environment" }),
      getCapabilities: () => ({ torch: false }),
      applyConstraints: () => Promise.resolve(),
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const fakeStream = new MediaStream();
    Object.defineProperty(fakeStream, "getVideoTracks", {
      value: () => [fakeTrack],
    });
    Object.defineProperty(fakeStream, "getTracks", {
      value: () => [fakeTrack],
    });
    if (!navigator.mediaDevices) return;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: () => Promise.resolve(fakeStream),
    });
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: () => Promise.resolve(),
    });
  });

  await page.goto("/patient/pulse");
  await page.getByRole("button", { name: "Start measurement" }).click();
  await page.getByRole("button", { name: "Start measurement" }).click();
  await expect(
    page.getByRole("tabpanel", { name: "Measure" }).getByRole("status").filter({
      hasText: "Rear-camera torch is unavailable",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Try ambient-light measurement" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry camera" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Finger placement" })).toBeVisible();
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __stoppedTracks: number }).__stoppedTracks,
      ),
    )
    .toBeGreaterThanOrEqual(1);

  await page.getByRole("button", { name: "Try ambient-light measurement" }).click();
  await expect(page.getByText("Ambient-light fallback · stricter checks")).toBeVisible();
  await expect(page.getByText("Position your finger")).toBeVisible();
  await page
    .getByRole("tabpanel", { name: "Measure" })
    .getByRole("button", { name: "Cancel measurement" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Real-time camera pulse measurement" }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __stoppedTracks: number }).__stoppedTracks,
      ),
    )
    .toBeGreaterThanOrEqual(2);
  await expect(page.getByText(/BPM/)).toHaveCount(0);
});
