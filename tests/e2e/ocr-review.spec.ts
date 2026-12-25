import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createCanvas } from "@napi-rs/canvas";

const id = "65a000000000000000000124";
const filename = "photo_2026-12-03_02-22-54.jpg";

test("opens the uploaded document, transitions to review, and saves corrections", async ({ page }) => {
  const canvas = createCanvas(400, 600);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 400, 600);
  ctx.fillStyle = "#222";
  ctx.font = "24px sans-serif";
  ctx.fillText("Synthetic prescription — review", 8, 50);
  ctx.fillText("Synthetic Medicine, 5 mg", 24, 100);
  const image = canvas.toBuffer("image/jpeg");
  await page.route((url) => url.pathname === "/api/auth/me", (route) => route.fulfill({
    json: { user: { _id: id, role: "PATIENT", name: "Synthetic Patient" } },
  }));
  let uploadCount = 0;
  await page.route((url) => url.pathname === "/api/records/upload", async (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postData()?.includes(filename)).toBe(true);
    uploadCount++;
    await route.fulfill({ status: 201, json: { id } });
  });
  const extracted = {
    title: "Synthetic prescription", category: "PRESCRIPTION", reportDate: null,
    laboratory: null, hospital: null, observations: [], medications: [], diagnoses: [],
    prescription: { prescriber: null, unreadable: 1, medicines: [{
      name: "Mistaken OCR", strength: null, dosage: null, frequency: null,
      duration: null, sourceText: "", page: 1, review: "NEEDS_REVIEW",
    }] },
  };
  let reviewReady = false;
  let processing = false;
  let saved: typeof extracted | undefined;
  await page.route((url) => url.pathname === "/api/records/" + id, (route) => route.fulfill({
    json: {
      worker: { online: true },
      record: {
        _id: id, patientId: id, authorId: id, fileId: id, mime: "image/jpeg", filename,
        title: extracted.title, category: extracted.category, createdAt: "2026-12-02T20:22:54.000Z",
        status: saved ? "COMPLETED" : reviewReady ? "NEEDS_REVIEW" : processing ? "PROCESSING" : "QUEUED",
        extractionState: processing ? "OCR_COMPLETED" : "PENDING",
        verification: saved ? "PATIENT_CONFIRMED" : reviewReady ? "OCR_EXTRACTED" : "UNREVIEWED",
        ...(reviewReady ? {
          extracted, pageCount: 1, pageTexts: [
            { text: "Synthetic prescription / difficult handwriting", page: 1, method: "IMAGE_OCR", confidence: 44 },
          ],
        } : {}),
        ...(saved ? { confirmed: saved, reviewedAt: "2026-12-03T00:00:00.000Z", patientCorrected: true } : {}),
      },
    },
  }));
  await page.route((url) => url.pathname === "/api/records/" + id + "/file", (route) =>
    route.fulfill({ contentType: "image/jpeg", body: image }));
  await page.route((url) => url.pathname === "/api/records/" + id + "/review", async (route) => {
    saved = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/patient/records/upload");
  await page.getByLabel("Select medical reports").setInputFiles({ name: filename, mimeType: "image/jpeg", buffer: image });
  await page.getByRole("button", { name: "Upload & process" }).click();
  await expect(page).toHaveURL(new RegExp("/patient/records/" + id + "$"));
  await expect(page.getByText(/This report is queued/)).toBeVisible();
  processing = true;
  await expect(page.getByText("Extracting information…")).toBeVisible();
  reviewReady = true;
  await expect(page.getByText(/Extraction finished/)).toBeVisible();
  await expect(page.getByText(/This report is queued/)).toHaveCount(0);
  await expect(
    page.getByText("3 Dec 2026, 02:22 (Asia/Dhaka)", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Report date not available — review required")).toBeVisible();
  await expect(page.getByRole("img", { name: filename })).toBeVisible();
  await expect(page.getByText(/could not be read reliably/)).toBeVisible();
  const form = page.locator(".review-form");
  await form.getByLabel("Medicine", { exact: true }).fill("Corrected synthetic medicine");
  await form.getByLabel("Strength", { exact: true }).fill("5 mg");
  await form.getByRole("button", { name: "Add a medicine" }).click();
  await form.getByLabel("Medicine", { exact: true }).last().fill("Remove this");
  await form.getByRole("button", { name: "Remove", exact: true }).last().click();
  await form.getByRole("button", { name: "Confirm & save to my records" }).click();
  await expect(page.getByText("Patient corrected", { exact: true })).toBeVisible();
  expect(saved?.prescription.medicines.map((medicine) => [medicine.name, medicine.strength])).toEqual([["Corrected synthetic medicine", "5 mg"]]);
  expect(uploadCount).toBe(1);
  const directory = process.env.OCR_SCREENSHOT_DIR;
  for (const width of [320, 360, 375, 390, 430, 768, 1366]) {
    await page.setViewportSize({ width, height: 950 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.locator(".document-detail-grid").scrollIntoViewIfNeeded();
    const preview = await page.locator(".document-preview").boundingBox();
    const panel = await page.locator(".extraction-pane").boundingBox();
    expect(preview).not.toBeNull();
    expect(panel).not.toBeNull();
    if (width <= 768) expect(panel!.y).toBeGreaterThan(preview!.y);
    else expect(panel!.x).toBeGreaterThan(preview!.x);
    if (directory) await page.screenshot({ path: `${directory}/review-${test.info().project.name}-${width}.png`, fullPage: true });
  }
  await page.getByRole("tab", { name: /OCR text/ }).click();
  await expect(page.getByText("Synthetic prescription / difficult handwriting")).toBeVisible();
});

test("accepts a PDF in the same review upload flow", async ({ page }) => {
  const pdf = await readFile("demo/fixtures/fixture-text-multipage.pdf");
  await page.route((url) => url.pathname === "/api/auth/me", (route) => route.fulfill({
    json: { user: { _id: id, role: "PATIENT", name: "Synthetic Patient" } },
  }));
  await page.route((url) => url.pathname === "/api/records/upload", (route) =>
    route.fulfill({ status: 201, json: { id } }));
  await page.route((url) => url.pathname === "/api/records/" + id, (route) =>
    route.fulfill({ json: { worker: { online: true }, record: {
      _id: id, title: "Synthetic PDF", status: "QUEUED", verification: "UNREVIEWED", category: "UNKNOWN",
    } } }));
  await page.goto("/patient/records/upload");
  await page.getByLabel("Select medical reports").setInputFiles({ name: "synthetic.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByRole("button", { name: "Upload & process" }).click();
  await expect(page).toHaveURL(new RegExp("/patient/records/" + id + "$"));
  await expect(page.getByText(/This report is queued/)).toBeVisible();
});
