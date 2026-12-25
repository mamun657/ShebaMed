import { expect, test } from "@playwright/test";

const viewportMatrix = [
  [320, 568],
  [360, 640],
  [375, 812],
  [390, 844],
  [414, 896],
  [430, 932],
  [600, 960],
  [620, 900],
  [650, 900],
  [651, 900],
  [700, 900],
  [768, 1024],
  [800, 900],
  [900, 900],
  [1024, 768],
  [1366, 768],
  [1440, 900],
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

test("public, guest, information, and auth pages fit the 17-viewport matrix", async (
  { page },
  testInfo,
) => {
  test.skip(testInfo.project.name === "mobile", "The desktop project runs the explicit viewport matrix.");

  for (const route of responsiveRoutes) {
    await page.goto(route);
    await expect(page.locator("body")).toBeVisible();

    for (const [width, height] of viewportMatrix) {
      await page.setViewportSize({ width, height });
      if (width <= 900) {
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
