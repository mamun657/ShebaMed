import { expect, test, type Page } from "@playwright/test";

async function signInThroughUi(
  page: Page,
  phone: string,
  password: string,
) {
  await page.goto("/login");
  await page.locator('input[name="phone"]').fill(phone);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

async function openNav(page: Page, name: string) {
  const link = page.getByRole("link", { name, exact: true });
  const toggle = page.getByRole("button", { name: "Toggle menu" });
  if (await toggle.isVisible()) await toggle.click();
  await expect(link).toBeVisible();
  await link.click();
}

async function expectNoHorizontalOverflow(page: Page) {
  for (const width of [390, 820, 1440]) {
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
}

async function expectNoDemoBadge(page: Page) {
  await expect(page.locator(".demo-badge, .demo-module-toolbar")).toHaveCount(0);
  await expect(page.getByText("Demo Mode", { exact: true })).toHaveCount(0);
}

async function expectPulseResponsive(page: Page) {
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
}

test("patient medications, Pulse, booking, and pharmacy workflows", async ({
  page,
}) => {
  test.skip(
    !process.env.E2E_PATIENT_PHONE || !process.env.E2E_PATIENT_PASSWORD,
    "Configure E2E_PATIENT_PHONE and E2E_PATIENT_PASSWORD",
  );
  test.setTimeout(240_000);

  await signInThroughUi(
    page,
    process.env.E2E_PATIENT_PHONE!,
    process.env.E2E_PATIENT_PASSWORD!,
  );

  await openNav(page, "Medications & Reminders");
  await expect(
    page.getByRole("heading", {
      name: "Medications & Reminders",
      level: 1,
    }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("tab", { name: "Today’s Schedule" })).toBeVisible();

  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: () =>
        Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
    });
  });
  await openNav(page, "Pulse monitoring");
  await expect(
    page.getByRole("heading", { name: "Pulse monitoring", level: 1 }),
  ).toBeVisible();
  await expectPulseResponsive(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Start measurement" }).click();
  await expect(page.getByRole("heading", { name: "Device preparation" })).toBeVisible();
  await expect(page.getByText("Not requested")).toBeVisible();
  await page.getByRole("button", { name: "Start measurement" }).click();
  await expect(
    page.getByRole("alert"),
  ).toContainText("Camera permission was denied");
  await expect(page.getByText("DEMO RESULT — NOT A REAL MEASUREMENT")).toHaveCount(0);

  await openNav(page, "Consult doctor");
  await expect(
    page.getByRole("heading", { name: "Consult doctor", level: 1 }),
  ).toBeVisible();
  await expectNoDemoBadge(page);
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Book appointment" }).first().click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByRole("button", { name: /11:00 AM.*Booked/ }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "10:00 AM" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Consultation reason").fill("Fictional follow-up review");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByText("Appointment request preview created")).toBeVisible();
  await expect(
    page
      .locator(".connect-booking-confirmation")
      .getByText("Requested", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "View my appointments" }).click();
  await expectNoHorizontalOverflow(page);

  await openNav(page, "Pharmacy");
  await expect(
    page.getByRole("heading", { name: "Pharmacy", exact: true, level: 1 }),
  ).toBeVisible();
  await expectNoDemoBadge(page);
  await expect(page.getByText("No live stock or pharmacy service is connected.")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("tab", { name: "Order medicine" }).click();
  for (let step = 0; step < 5; step += 1) {
    await page.getByRole("button", { name: "Continue" }).click();
  }
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(page.getByText("Medicine request preview created")).toBeVisible();
});

test("doctor workspace demo pages remain responsive", async ({ page }) => {
  test.skip(
    !process.env.E2E_DOCTOR_PHONE || !process.env.E2E_DOCTOR_PASSWORD,
    "Configure E2E_DOCTOR_PHONE and E2E_DOCTOR_PASSWORD",
  );
  await signInThroughUi(
    page,
    process.env.E2E_DOCTOR_PHONE!,
    process.env.E2E_DOCTOR_PASSWORD!,
  );
  await openNav(page, "Appointments");
  await expect(
    page.getByRole("heading", { name: "Appointments", exact: true, level: 1 }),
  ).toBeVisible();
  await expectNoDemoBadge(page);
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openNav(page, "Consultations");
  await expect(
    page.getByRole("heading", { name: "Consultations", exact: true, level: 1 }),
  ).toBeVisible();
  await expectNoDemoBadge(page);
  await expectNoHorizontalOverflow(page);
});

test("pharmacy workspace demo pages remain responsive", async ({ page }) => {
  test.skip(
    !process.env.E2E_PHARMACY_PHONE || !process.env.E2E_PHARMACY_PASSWORD,
    "Configure E2E_PHARMACY_PHONE and E2E_PHARMACY_PASSWORD",
  );
  await signInThroughUi(
    page,
    process.env.E2E_PHARMACY_PHONE!,
    process.env.E2E_PHARMACY_PASSWORD!,
  );
  await openNav(page, "Orders & Requests");
  await expect(
    page.getByRole("heading", { name: "Orders & Requests", level: 1 }),
  ).toBeVisible();
  await expectNoDemoBadge(page);
  await expectNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openNav(page, "Medicine Availability");
  await expect(
    page.getByRole("heading", { name: "Medicine Availability", level: 1 }),
  ).toBeVisible();
  await expectNoDemoBadge(page);
  await expect(page.getByText("Sample stock only · no live inventory is read or changed.")).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
