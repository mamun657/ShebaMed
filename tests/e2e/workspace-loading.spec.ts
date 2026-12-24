import { expect, test } from "@playwright/test";

test("workspace navigation cancels stale data, omits upload requests and redirects an expired session", async ({ page, isMobile }) => {
  const auth = { user: { _id: "patient", role: "PATIENT", name: "Synthetic Patient" } };
  const reads: string[] = [];
  let releaseRecords!: () => void;
  const delayed = new Promise<void>((resolve) => { releaseRecords = resolve; });
  let expired = false;
  await page.route("**/api/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/api/auth/heartbeat") {
      await route.fulfill({ json: { lastSeenAt: new Date().toISOString() } });
      return;
    }
    if (endpoint === "/api/medadhere/notifications") {
      await route.fulfill({ json: { notifications: [], unreadCount: 0 } });
      return;
    }
    reads.push(endpoint);
    if (endpoint === "/api/auth/me") {
      await route.fulfill(expired ? { status: 401, json: { error: "Your session has expired" } } : { json: auth });
    } else if (endpoint === "/api/records") {
      await delayed;
      await route.fulfill({ json: { records: [{
        _id: "previous", title: "Stale synthetic report", filename: "previous.pdf",
        category: "LAB", verification: "UNVERIFIED", status: "COMPLETED",
      }] } }).catch(() => {});
    } else {
      await route.fulfill({ json: {} });
    }
  });
  async function go(link: string) {
    if (isMobile) await page.getByRole("button", { name: "Toggle menu" }).click();
    await page.locator(`.sidebar a[href="${link}"]`).click();
    await expect(page).toHaveURL(new RegExp(link + "$"));
    await expect(page.locator(".header-user")).toContainText("Synthetic Patient");
  }
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/patient/records/upload");
  await expect(page.locator(".upload-panel")).toBeVisible();
  expect(reads).toEqual(["/api/auth/me"]);
  try {
    await go("/patient/records");
    await expect.poll(() => reads.filter((endpoint) => endpoint === "/api/records").length).toBe(1);
    await expect(page.getByText("Loading your workspace…")).toHaveCount(0);
    await go("/patient/records/upload");
    await expect(page.locator(".upload-panel")).toBeVisible();
  } finally {
    releaseRecords();
  }
  await expect(page.getByText("Stale synthetic report")).toHaveCount(0);
  expect(reads).toEqual(["/api/auth/me", "/api/auth/me", "/api/records", "/api/auth/me"]);
  expired = true;
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(errors).toEqual([]);
});

test("dismissing the sharing success notice keeps the one-time code and QR", async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/api/auth/me") {
      await route.fulfill({ json: { user: { _id: "patient", role: "PATIENT", name: "Synthetic Patient" } } });
    } else if (endpoint === "/api/access/code" && route.request().method() === "POST") {
      await route.fulfill({ json: { code: "synthetic-one-time-code", expiresInMinutes: 10 } });
    } else if (endpoint === "/api/access") {
      await route.fulfill({ json: { requests: [], grants: [] } });
    } else {
      await route.fulfill({ json: { records: [] } });
    }
  });
  await page.goto("/patient/doctor-access");
  await page.getByRole("button", { name: "Create sharing code" }).click();
  await expect(page.getByText("Sharing code created")).toBeVisible();
  await expect(page.locator(".share-code code")).toHaveText("synthetic-one-time-code");
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(page.getByText("Sharing code created")).toHaveCount(0);
  await expect(page.locator(".share-code code")).toHaveText("synthetic-one-time-code");
  await page.getByRole("button", { name: "Show QR code" }).click();
  await expect(page.locator(".sharing-qr-image")).toHaveAttribute("src", /^data:image\/png;base64,/);
});

test("a records failure does not block sharing and permission management", async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    if (endpoint === "/api/auth/me") {
      await route.fulfill({ json: { user: { _id: "patient", role: "PATIENT", name: "Synthetic Patient" } } });
    } else if (endpoint === "/api/records") {
      await route.fulfill({ status: 503, json: { error: "Records temporarily unavailable" } });
    } else {
      await route.fulfill({ json: { requests: [], grants: [] } });
    }
  });
  await page.goto("/patient/doctor-access");
  await expect(page.getByText("Records temporarily unavailable", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create sharing code" })).toBeEnabled();
  await expect(page.getByText("No permissions granted yet.")).toBeVisible();
  await expect(page.getByText("Loading your workspace…")).toHaveCount(0);
});
