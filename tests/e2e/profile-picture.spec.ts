import { expect, test } from "@playwright/test";
import { createCanvas } from "@napi-rs/canvas";

const userId = "65a000000000000000000150";

function createPhoto() {
  const canvas = createCanvas(80, 60);
  const context = canvas.getContext("2d");
  context.fillStyle = "#e87a1e";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return {
    png: canvas.toBuffer("image/png"),
    jpeg: canvas.toBuffer("image/jpeg", 85),
  };
}

test("profile photo uploads, updates the header, removes, and fits mobile", async ({
  page,
}, testInfo) => {
  let photoTimestamp: string | null = null;
  let uploaded = false;
  let removed = false;
  const { png, jpeg } = createPhoto();

  await page.route((url) => url.pathname === "/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: {
          _id: userId,
          name: "Synthetic Profile Patient",
          role: "PATIENT",
          status: "ACTIVE",
          shebamedId: "SM-P-SYNTHETIC",
          phoneE164: "+8801700000150",
          professionalStatus: "",
          createdAt: "2026-01-01T00:00:00.000Z",
          profilePictureUpdatedAt: photoTimestamp,
        },
        profile: {},
      },
    }),
  );
  await page.route((url) => url.pathname === "/api/profile/photo", async (route) => {
    if (route.request().method() === "GET") {
      if (!photoTimestamp) return route.fulfill({ status: 404, json: { error: "Not found" } });
      return route.fulfill({ status: 200, contentType: "image/jpeg", body: jpeg });
    }
    if (route.request().method() === "POST") {
      uploaded = true;
      photoTimestamp = "2026-12-20T00:00:00.000Z";
      return route.fulfill({ status: 201, json: { updatedAt: photoTimestamp } });
    }
    if (route.request().method() === "DELETE") {
      removed = true;
      photoTimestamp = null;
      return route.fulfill({ status: 200, json: { removed: true } });
    }
    return route.fulfill({ status: 405 });
  });

  await page.goto("/patient/profile");
  await expect(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
  await expect(page.getByText("Profile photo is optional and visible only to you.")).toBeVisible();
  const photoInput = page.getByLabel("Choose a JPG, PNG, or WebP profile photo");
  await photoInput.setInputFiles({
    name: "synthetic-avatar.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(page.getByAltText("Selected profile photo preview")).toBeVisible();
  await page.locator(".profile-picture-selected").getByRole("button", { name: "Upload photo" }).click();
  await expect.poll(() => uploaded).toBe(true);
  await expect(page.locator(".app-header .avatar img")).toBeVisible();

  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect.poll(() => removed).toBe(true);
  await expect(page.locator(".app-header .avatar img")).toHaveCount(0);

  if (testInfo.project.name === "mobile") {
    const dimensions = await page.evaluate(() => ({
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1);
  }
});
