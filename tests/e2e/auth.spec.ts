import { expect, test, chromium } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const authViewports = [
  [320, 568],
  [360, 640],
  [375, 812],
  [390, 844],
  [414, 896],
  [1024, 768],
  [1440, 900],
] as const;

test("login and registration prioritize their forms and render the supplied SVG", async ({
  page,
  baseURL,
}) => {
  for (const route of ["/login", "/register"]) {
    for (const [width, height] of authViewports) {
      await page.setViewportSize({ width, height });
      await page.goto(new URL(route, baseURL!).toString());

      const main = page.locator(".auth-main");
      const story = page.locator(".auth-story");
      const illustration = page.locator(".auth-story-illustration");
      await expect(main).toBeVisible();
      await expect(illustration).toBeVisible();
      await expect(illustration).toHaveAttribute(
        "src",
        "/images/shebamed-auth.svg",
      );
      await expect
        .poll(() =>
          illustration.evaluate((image) => (image as HTMLImageElement).naturalWidth),
        )
        .toBe(1448);

      const layout = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(layout.scrollWidth, `${route} overflows at ${width}px`).toBeLessThanOrEqual(
        layout.clientWidth,
      );

      const mainBox = await main.boundingBox();
      const storyBox = await story.boundingBox();
      expect(mainBox).not.toBeNull();
      expect(storyBox).not.toBeNull();
      if (width <= 900) {
        expect(mainBox!.y).toBeLessThan(storyBox!.y);
        await expect(illustration).toBeInViewport();
        const artBox = await illustration.boundingBox();
        expect(artBox!.width).toBeLessThanOrEqual(64);
      } else {
        expect(storyBox!.x + storyBox!.width).toBeLessThanOrEqual(mainBox!.x + 1);
      }

      if (route === "/login") {
        await expect(page.getByLabel("Mobile number")).toBeInViewport();
        await expect(page.locator('input[name="password"]')).toBeInViewport();
        await expect(
          page.getByRole("button", { name: "Sign in" }),
        ).toBeInViewport();
      } else {
        await expect(page.getByLabel("Full name")).toBeInViewport();
      }
    }
  }
});

test("registration and login sessions survive a browser restart", async ({
  baseURL,
}, testInfo) => {
  test.skip(
    process.env.E2E_AUTH_TESTS !== "1",
    "Set E2E_AUTH_TESTS=1 and point the app at an isolated test database",
  );
  test.skip(
    testInfo.project.name !== "desktop",
    "The browser-restart flow runs once in the desktop browser project",
  );

  const profile = await mkdtemp(join(tmpdir(), "shebamed-auth-"));
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  const phone = "018" + String(Date.now()).slice(-8);
  const doctorPhone = "019" + String(Date.now() + 1).slice(-8);
  const password = "SyntheticPersistentPassword!";
  const appUrl = new URL("/", baseURL!);

  try {
    context = await chromium.launchPersistentContext(profile, {
      headless: true,
      viewport: { width: 1280, height: 900 },
    });
    let page = context.pages()[0] ?? (await context.newPage());
    await page.goto(new URL("/register", appUrl).toString());
    await page.getByLabel("Full name").fill("Synthetic Persistent Patient");
    await page.getByLabel("Mobile number").fill(phone);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('input[name="confirmPassword"]').fill(password);
    await page.locator('input[name="consent"]').check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(
      page.getByRole("heading", { name: "Save your recovery codes." }),
    ).toBeVisible({ timeout: 45_000 });
    await page
      .getByRole("checkbox", { name: "I have saved my recovery codes securely." })
      .check();
    await page.getByRole("button", { name: /Go to my dashboard/ }).click();
    await expect(page).toHaveURL(/\/patient\/dashboard$/);

    await context.close();
    context = await chromium.launchPersistentContext(profile, {
      headless: true,
      viewport: { width: 1280, height: 900 },
    });
    page = context.pages()[0] ?? (await context.newPage());
    await page.goto(new URL("/login", appUrl).toString());
    const restoredSession = await page.evaluate(async () => {
      const response = await fetch("/api/auth/me");
      return { status: response.status, body: await response.json() };
    });
    expect(restoredSession.status).toBe(200);
    expect(restoredSession.body.user.role).toBe("PATIENT");

    const invalidPhoneLogin = await page.evaluate(async () => {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: "not-a-mobile-number",
          password: "SyntheticPersistentPassword!",
        }),
      });
      return response.status;
    });
    expect(invalidPhoneLogin).toBe(400);
    const invalidPasswordLogin = await page.evaluate(
      async ({ phone }) => {
        const response = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            phone,
            password: "IncorrectSyntheticPassword!",
          }),
        });
        return response.status;
      },
      { phone },
    );
    expect(invalidPasswordLogin).toBe(401);

    const secondTab = await context.newPage();
    await secondTab.goto(new URL("/login", appUrl).toString());
    const secondTabSession = await secondTab.evaluate(async () => {
      const response = await fetch("/api/auth/me");
      return response.status;
    });
    expect(secondTabSession).toBe(200);

    const logout = await page.evaluate(async () => {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return response.status;
    });
    expect(logout).toBe(200);
    const revokedSession = await secondTab.evaluate(async () => {
      const response = await fetch("/api/auth/me");
      return response.status;
    });
    expect(revokedSession).toBe(401);
    await secondTab.close();

    await page.locator('input[name="phone"]').fill(phone);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/patient\/dashboard$/);

    await page.goto(new URL("/register/doctor", appUrl).toString());
    await page.getByLabel("Full name").fill("Synthetic Persistent Doctor");
    await page.getByLabel("Mobile number").fill(doctorPhone);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('input[name="confirmPassword"]').fill(password);
    await page.getByLabel("BMDC registration number").fill("DEMO-AUTH-TEST");
    await page.getByLabel("Specialization").fill("General practice");
    await page.getByLabel("Workplace").fill("Synthetic clinic");
    await page
      .getByLabel("Credential details")
      .fill("Synthetic test profile; not a real clinician.");
    await page.locator('input[name="consent"]').check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(
      page.getByRole("heading", { name: "Save your recovery codes." }),
    ).toBeVisible({ timeout: 45_000 });
    await page
      .getByRole("checkbox", { name: "I have saved my recovery codes securely." })
      .check();
    await page.getByRole("button", { name: /Go to my dashboard/ }).click();
    await expect(page).toHaveURL(/\/doctor\/dashboard$/);

    await page.evaluate(async () => {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
    });
    await page.goto(new URL("/login", appUrl).toString());
    await page.locator('input[name="phone"]').fill(doctorPhone);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/doctor\/dashboard$/);
  } finally {
    if (context) await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
