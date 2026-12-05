import { expect, test } from "@playwright/test";

async function openMobileNavigation(page: import("@playwright/test").Page) {
  const toggle = page.getByRole("button", { name: "Toggle menu" });
  if (await toggle.isVisible()) await toggle.click();
}

test("homepage opens Guest Mode and all role previews stay API-free", async ({
  page,
}) => {
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) {
      apiRequests.push(request.url());
    }
  });

  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Explore as Guest" }).first(),
  ).toBeVisible();
  await page.getByRole("link", { name: "Explore as Guest" }).first().click();
  await expect(page).toHaveURL(/\/guest$/);
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByText("Admin Dashboard", { exact: true })).toHaveCount(0);

  const roles = [
    ["patient", "Patient Dashboard"],
    ["doctor", "Doctor Dashboard"],
    ["pharmacy", "Pharmacy Dashboard"],
  ] as const;
  for (const [role, heading] of roles) {
    await page.goto("/guest");
    const card = page.locator(`a[href="/${role}/guest/dashboard"]`);
    await expect(card).toBeVisible();
    await expect(card).toContainText("Explore Dashboard");
    await card.click();
    await expect(page).toHaveURL(new RegExp(`/${role}/guest/dashboard$`));
    await expect(page.getByText("Guest Preview — Synthetic Data Only").first()).toBeVisible();
    await expect(page.getByText(heading, { exact: true })).toBeVisible();
  }
  expect(apiRequests).toEqual([]);
});

test("guest navigation preserves its prefix and protected actions only prompt", async ({
  page,
}) => {
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) {
      apiRequests.push(request.url());
    }
  });

  await page.goto("/patient/guest/dashboard");
  await openMobileNavigation(page);
  await page.getByRole("link", { name: "My Medical Records" }).click();
  await expect(page).toHaveURL("/patient/guest/records");
  await openMobileNavigation(page);
  await page.getByRole("link", { name: "Upload Document" }).click();
  await expect(page).toHaveURL("/patient/guest/records/upload");
  await page.getByRole("button", { name: "Sign In to Upload" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Login or Create Your Account" })).toBeVisible();
  await dialog.getByRole("button", { name: "Continue Exploring" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page).toHaveURL("/patient/guest/records/upload");

  await page.goto("/patient/guest/ai-assistant");
  await page.getByRole("button", { name: "Ask the Assistant" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Continue Exploring" }).click();
  await page.goto("/patient/guest/medications");
  await page.getByRole("button", { name: "Mark as Taken" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Continue Exploring" }).click();

  await page.goto("/patient/guest/records/synthetic-cbc-report");
  await page.getByRole("button", { name: "Access Original File" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Continue Exploring" }).click();

  await page.goto("/doctor/guest/appointments");
  await page.getByRole("button", { name: "Book Appointment" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Continue Exploring" }).click();

  await page.goto("/pharmacy/guest/orders");
  await page.getByRole("button", { name: "Place Sample Order" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Continue Exploring" }).click();
  expect(apiRequests).toEqual([]);
});

test("all role navigation sections stay inside Guest Mode", async ({ page }) => {
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) {
      apiRequests.push(request.url());
    }
  });
  const sections = {
    patient: [
      "dashboard", "records", "records/upload", "timeline", "medications",
      "pulse", "consult", "pharmacy", "ai-assistant", "doctor-access",
      "doctor-records", "profile", "settings",
    ],
    doctor: [
      "dashboard", "requests", "patients", "history", "ai-assistant",
      "encounters", "appointments", "consultations", "upload", "profile",
      "settings",
    ],
    pharmacy: [
      "dashboard", "requests", "patients", "history", "ai-assistant",
      "upload", "encounters", "dispensing", "orders", "inventory", "profile",
      "settings",
    ],
  } as const;

  for (const [role, routes] of Object.entries(sections)) {
    await page.goto(`/${role}/guest/dashboard`);
    for (const route of routes) {
      await openMobileNavigation(page);
      const link = page.locator(
        `nav[aria-label="Guest dashboard navigation"] a[href="/${role}/guest/${route}"]`,
      );
      await expect(link).toBeVisible();
      await link.click();
      await expect(page).toHaveURL(`/${role}/guest/${route}`);
      await expect(page.getByRole("main")).toBeVisible();
    }
  }
  expect(apiRequests).toEqual([]);
});


test("guest pages localize and remain usable on mobile", async ({ page }) => {
  await page.goto("/guest");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Switch language to Bangla" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "bn");
  await page.getByRole("link", { name: /ড্যাশবোর্ড দেখুন/ }).first().click();
  await expect(page).toHaveURL(/\/patient\/guest\/dashboard$/);
  await expect(page.getByText("অতিথি প্রিভিউ — শুধু কৃত্রিম তথ্য").first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  const menu = page.getByRole("button", { name: "মেনু খুলুন বা বন্ধ করুন" });
  if (await menu.isVisible()) {
    await menu.click();
    await expect(page.getByRole("link", { name: "আমার চিকিৎসা-নথি" })).toBeVisible();
    await page.getByRole("link", { name: "আমার চিকিৎসা-নথি" }).click();
    await expect(page).toHaveURL("/patient/guest/records");
  }
});

test("guest selection styles apply at desktop, tablet, and mobile widths", async ({
  page,
}) => {
  await page.goto("/guest");
  const cards = page.locator(".guest-role-card");
  await expect(cards).toHaveCount(3);

  for (const [width, height, columns] of [
    [1440, 900, 3],
    [1024, 768, 3],
    [768, 1024, 2],
    [390, 844, 1],
  ]) {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(() => {
      const gridElement = document.querySelector(".guest-role-cards");
      const card = document.querySelector(".guest-role-card");
      if (!gridElement || !card) throw new Error("Guest selection styles are missing.");
      return {
        columns: getComputedStyle(gridElement).gridTemplateColumns.split(" ").length,
        cardBackground: getComputedStyle(card).backgroundColor,
        cardShadow: getComputedStyle(card).boxShadow,
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      };
    });

    expect(layout.columns).toBe(columns);
    expect(layout.cardBackground).toBe("rgb(255, 255, 255)");
    expect(layout.cardShadow).not.toBe("none");
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.viewportWidth);
  }
});

test("guest auth dialog is centered and closes with Escape, backdrop, or close button", async ({
  page,
}) => {
  await page.goto("/patient/guest/medications");
  const trigger = page.locator(".guest-protected-actions button").first();
  const dialog = page.getByRole("dialog");

  await trigger.click();
  await expect(dialog).toBeVisible();
  const layout = await dialog.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    return {
      position: style.position,
      width: rect.width,
      centered:
        Math.abs(rect.x + rect.width / 2 - viewportWidth / 2) < 1 &&
        Math.abs(rect.y + rect.height / 2 - viewportHeight / 2) < 1,
      backdrop: getComputedStyle(element, "::backdrop").backgroundColor,
    };
  });
  expect(layout.position).toBe("fixed");
  expect(layout.width).toBeLessThanOrEqual(440);
  expect(layout.centered).toBe(true);
  expect(layout.backdrop).not.toBe("rgba(0, 0, 0, 0)");
  await expect(dialog.getByRole("button", { name: "Close dialog" })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();

  await trigger.click();
  await page.mouse.click(1, 1);
  await expect(dialog).not.toBeVisible();

  await trigger.click();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await expect(dialog).not.toBeVisible();
});

test("unauthenticated authenticated workspace still redirects to login", async ({
  page,
}) => {
  await page.route("**/api/auth/me**", (route) =>
    route.fulfill({ status: 401, json: { error: "Unauthorized" } }),
  );
  await page.goto("/patient/dashboard");
  await expect(page).toHaveURL(/\/login$/);
});
