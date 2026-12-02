import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

const id = "65a000000000000000000123";
const detail = "/patient/records/" + id;
const download = "/api/records/" + id + "/file";

test("renders the original PDF and navigates between pages without a browser PDF plug-in", async ({ page }) => {
  const bytes = await readFile("demo/fixtures/fixture-text-multipage.pdf");
  await page.route((url) => url.pathname === "/api/auth/me", (route) => route.fulfill({
    json: { user: { _id: "synthetic-patient", role: "PATIENT", name: "Synthetic Patient" } },
  }));
  await page.route((url) => url.pathname === "/api/records/" + id, (route) => route.fulfill({
    json: { record: { _id: id, fileId: "synthetic", title: "Synthetic PDF", filename: "Synthetic PDF.pdf",
      mime: "application/pdf", status: "READY", verification: "UNVERIFIED", category: "LAB_REPORT" } },
  }));
  let requests = 0;
  await page.route((url) => url.pathname === download && url.searchParams.get("view") === "inline", (route) => {
    if (++requests === 1) return route.fulfill({ status: 404, json: { error: "Unavailable" } });
    return route.fulfill({ contentType: "application/pdf", body: bytes });
  });

  await page.goto(detail);
  await expect(page.getByText("Document unavailable.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("img", { name: /Synthetic PDF.pdf · Page 1/ })).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByRole("img", { name: /Synthetic PDF.pdf · Page 2/ })).toBeVisible();
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.getByRole("img", { name: /Synthetic PDF.pdf · Page 1/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open original report" })).toHaveAttribute("href", download + "?view=inline");
  await expect(page.getByRole("link", { name: "Download original document" })).toHaveAttribute("href", download);
});
