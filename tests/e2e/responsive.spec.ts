import { expect, test } from "@playwright/test";

const viewportMatrix = [
  [320, 568],
  [360, 640],
  [375, 812],
  [390, 844],
  [430, 932],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1440, 900],
  [1024, 600],
  [1440, 600],
] as const;

const responsiveRoutes = [
  "/",
  "/guest",
  "/patient/guest/dashboard",
  "/patient/guest/records",
  "/patient/guest/records/upload",
  "/patient/guest/records/synthetic-cbc-report",
  "/patient/guest/timeline",
  "/patient/guest/medications",
  "/patient/guest/settings",
  "/doctor/guest/dashboard",
  "/doctor/guest/appointments",
  "/doctor/guest/patients",
  "/doctor/guest/settings",
  "/pharmacy/guest/dashboard",
  "/pharmacy/guest/orders",
  "/pharmacy/guest/inventory",
  "/pharmacy/guest/dispensing",
  "/pharmacy/guest/settings",
  "/login",
  "/register",
  "/register/doctor",
  "/register/pharmacy",
  "/recover-account",
  "/reset-password",
  "/about",
  "/how-it-works",
  "/features",
  "/for-doctors",
  "/privacy",
  "/terms",
  "/security",
] as const;

test("public, guest, information, and auth pages fit the viewport matrix", async (
  { page },
  testInfo,
) => {
  test.skip(testInfo.project.name === "mobile", "The desktop project runs the explicit viewport matrix.");

  for (const route of responsiveRoutes) {
    await page.goto(route);
    await expect(page.locator("body")).toBeVisible();

    for (const [width, height] of viewportMatrix) {
      await page.setViewportSize({ width, height });
      if (width <= 900 && route.startsWith("/patient/guest/")) {
        await page.waitForFunction(
          () => {
            const sidebar = document.querySelector(".app-layout .sidebar");
            return !sidebar || sidebar.getBoundingClientRect().right <= 1;
          },
          undefined,
          { timeout: 1500 },
        );
      }
      const layout = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(
        layout.scrollWidth,
        `${route} overflows at ${width}x${height}`,
      ).toBeLessThanOrEqual(layout.clientWidth);

      if (route === "/guest") {
        const columns = await page.locator(".guest-role-cards").evaluate((grid) =>
          getComputedStyle(grid).gridTemplateColumns.split(" ").length,
        );
        expect(columns).toBe(width > 900 ? 3 : width > 620 ? 2 : 1);
        await expect(page.locator(".guest-role-card")).toHaveCount(3);
        await expect(page.getByText("Admin Dashboard", { exact: true })).toHaveCount(0);
      }
      if (route === "/patient/guest/dashboard" && width <= 650) {
        const action = page.locator(".page-heading > .button");
        await expect(action).toContainText("Sign In to Your Account");
        expect(
          await action.evaluate((button) => getComputedStyle(button).fontSize),
        ).not.toBe("0px");
      }
    }
  }
});

test("authenticated patient and doctor workspaces fit the viewport matrix", async (
  { page },
  testInfo,
) => {
  test.skip(testInfo.project.name === "mobile", "The desktop project runs the explicit viewport matrix.");
  test.setTimeout(240_000);

  let activeRole: "PATIENT" | "DOCTOR" = "PATIENT";
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me") {
      await route.fulfill({
        json: {
          user: {
            _id: activeRole === "PATIENT" ? "synthetic-patient" : "synthetic-doctor",
            name: activeRole === "PATIENT" ? "Synthetic Patient" : "Synthetic Doctor",
            role: activeRole,
            status: "ACTIVE",
            professionalStatus: activeRole === "DOCTOR" ? "APPROVED" : null,
          },
          profile: {},
        },
      });
      return;
    }
    if (path === "/api/records")
      return route.fulfill({
        json: { records: [], worker: { online: true } },
      });
    if (path === "/api/access")
      return route.fulfill({ json: { requests: [], grants: [] } });
    if (path === "/api/medadhere/notifications")
      return route.fulfill({ json: { notifications: [], unreadCount: 0 } });
    if (path === "/api/medadhere/schedule")
      return route.fulfill({
        json: {
          date: "2026-01-01",
          today: "2026-01-01",
          timezone: "Asia/Dhaka",
          doses: [],
          prn: [],
        },
      });
    if (path === "/api/medadhere/overview")
      return route.fulfill({
        json: {
          today: "2026-01-01",
          timezone: "Asia/Dhaka",
          activeMedications: 0,
          activePlans: 0,
          scheduledPlans: 0,
          todayDoses: 0,
          todayTaken: 0,
          nextDose: null,
        },
      });
    if (path === "/api/medadhere/reminders")
      return route.fulfill({
        json: {
          preferences: {
            inApp: true,
            webPush: false,
            email: false,
            leadMinutes: 0,
            defaultSnoozeMinutes: 10,
            showMedicineNames: true,
            timezone: "Asia/Dhaka",
          },
          channels: {
            inApp: true,
            webPush: false,
            email: false,
            workerOnline: false,
            workerLastSeenAt: null,
            workerLastReminderCheckAt: null,
            workerLastReminderErrorAt: null,
          },
          vapidPublicKey: null,
          subscriptions: [],
        },
      });
    if (path === "/api/medadhere/plans")
      return route.fulfill({ json: { plans: [] } });
    if (path === "/api/medadhere/prescriptions")
      return route.fulfill({ json: { prescriptions: [] } });
    await route.fulfill({ json: {} });
  });

  const routes = [
    {
      role: "PATIENT" as const,
      paths: [
        "dashboard",
        "records",
        "records/upload",
        "records/synthetic-record",
        "medications",
        "pulse",
        "consult",
        "pharmacy",
        "ai-assistant",
        "doctor-access",
        "doctor-records",
        "profile",
        "settings",
      ],
    },
    {
      role: "DOCTOR" as const,
      paths: [
        "dashboard",
        "requests",
        "patients",
        "history",
        "ai-assistant",
        "encounters",
        "appointments",
        "consultations",
        "upload",
        "profile",
        "settings",
      ],
    },
  ];

  for (const workspace of routes) {
    if (activeRole !== workspace.role) {
      await page.goto("about:blank");
      activeRole = workspace.role;
    }
    for (const path of workspace.paths) {
      const route = `/${workspace.role.toLowerCase()}/${path}`;
      await page.goto(route);
      await expect(page.locator(".app-layout")).toBeVisible();
      await expect(page.locator(".header-user")).toContainText(
        workspace.role === "PATIENT" ? "Synthetic Patient" : "Synthetic Doctor",
      );

      for (const [width, height] of viewportMatrix) {
        await page.setViewportSize({ width, height });
        const layout = await page.evaluate(() => ({
          clientWidth: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
        }));
        expect(
          layout.scrollWidth,
          `${route} overflows at ${width}x${height}`,
        ).toBeLessThanOrEqual(layout.clientWidth);
        expect(
          await page.locator(".app-layout").count(),
          `${route} lost its workspace shell at ${width}x${height}`,
        ).toBe(1);
        if (width <= 900) {
          const sidebar = page.locator(".app-layout .sidebar");
          expect(
            await sidebar.count(),
            `${route} lost its sidebar at ${width}x${height}`,
          ).toBe(1);
          const sidebarVisibility = await sidebar.evaluate((element) =>
            getComputedStyle(element).visibility,
          );
          expect(
            sidebarVisibility,
            `${route} sidebar visibility at ${width}x${height}`,
          ).toBe("hidden");
        }
      }
    }
  }
});

test("homepage navigation opens accessibly at tablet and mobile widths", async ({
  page,
}) => {
  for (const [width, height] of [
    [800, 900],
    [650, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");

    const toggle = page.getByRole("button", { name: "Toggle navigation" });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#primary-navigation")).toBeVisible();
    await expect(page.locator('#primary-navigation a[href="#about"]')).toBeVisible();

    if (width <= 650) {
      await expect(
        page.locator('#primary-navigation a[href="/login"]'),
      ).toBeVisible();
      await expect(
        page.locator('#primary-navigation a[href="/register"]'),
      ).toBeVisible();
    }

    await page.keyboard.press("ArrowDown");
    await expect(page.locator('#primary-navigation a[href="#how-it-works"]')).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();

    await toggle.click();
    const outsideX = await page.evaluate(
      () => document.documentElement.clientWidth - 10,
    );
    await page.mouse.click(outsideX, height - 20);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  }
});

test("guest workspace drawer supports Escape, focus management, and backdrop dismissal", async ({
  page,
}) => {
  for (const [width, height] of [
    [768, 1024],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/patient/guest/dashboard");

    const toggle = page.getByRole("button", { name: "Toggle menu" });
    await toggle.click();
    const drawer = page.locator("#workspace-navigation");
    await expect(drawer).toHaveAttribute("role", "dialog");
    await expect(drawer).toHaveAttribute("aria-modal", "true");
    await expect(drawer.getByRole("link", { name: "Overview" })).toBeFocused();
    await expect(page.locator(".sidebar-backdrop.visible")).toBeVisible();

    await page.keyboard.press("Shift+Tab");
    expect(
      await page.evaluate(() =>
        document
          .querySelector("#workspace-navigation")
          ?.contains(document.activeElement),
      ),
    ).toBe(true);
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toBeFocused();

    await toggle.click();
    const backdropX = await page.evaluate(
      () => document.documentElement.clientWidth - 10,
    );
    await page.mouse.click(backdropX, Math.floor(height / 2));
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".sidebar-backdrop.visible")).toHaveCount(0);
  }
});
