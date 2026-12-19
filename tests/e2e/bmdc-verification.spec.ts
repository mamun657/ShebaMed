import { expect, test } from "@playwright/test";

const adminId = "65a000000000000000000130";
const doctorId = "65a000000000000000000131";

const doctor = (bmdcStatus: string, professionalStatus: string) => ({
  _id: doctorId,
  name: "Dr Synthetic",
  shebamedId: "DR-TEST-001",
  role: "DOCTOR",
  status: "ACTIVE",
  professionalStatus,
  reviewedAt: professionalStatus === "APPROVED" ? "2026-12-13T06:00:00.000Z" : null,
  reviewedBy: professionalStatus === "APPROVED" ? adminId : null,
  bmdcStatus,
  events: [],
  profile: {
    registrationNumber: "BMDC-TEST-42",
    specialization: "Synthetic medicine",
    workplace: "Synthetic hospital",
    credentialDetails: "Synthetic credentials for testing only",
    bmdcVerification:
      bmdcStatus === "VERIFIED"
        ? {
            status: "VERIFIED",
            method: "MANUAL_BMDC_ONLINE_REGISTER",
            reference: "Synthetic evidence",
            decidedBy: adminId,
            decidedAt: "2026-12-13T06:00:00.000Z",
          }
        : { status: bmdcStatus, reason: "Number not found in register" },
  },
});

test("doctor account approval and BMDC verification remain independent", async ({
  page,
}) => {
  let verified = false;
  let accountStatus = "PENDING";
  const posts: Record<string, unknown>[] = [];
  await page.route(
    (url) => url.pathname === "/api/auth/me",
    (route) =>
      route.fulfill({
        json: { user: { _id: adminId, role: "ADMIN", name: "Synthetic Admin" } },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/admin/doctors",
    (route) =>
      route.fulfill({
        json: { doctors: [doctor(verified ? "VERIFIED" : "UNVERIFIED", accountStatus)] },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/admin/doctor-verification",
    async (route) => {
      posts.push(route.request().postDataJSON());
      verified = true;
      await route.fulfill({ json: { ok: true } });
    },
  );
  await page.route(
    (url) => url.pathname === "/api/admin/review",
    async (route) => {
      posts.push(route.request().postDataJSON());
      accountStatus = String(posts.at(-1)?.decision);
      await route.fulfill({ json: { ok: true } });
    },
  );

  await page.goto("/admin/doctors");
  await expect(page.getByText("BMDC-TEST-42")).toBeVisible();
  await expect(page.getByText("Unverified")).toBeVisible();
  const approve = page.getByRole("button", { name: "Approve account" });
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(page.getByText("Account approved. Telemedicine remains unavailable until manual BMDC verification is completed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve account" })).toHaveCount(0);
  expect(posts[0]).toMatchObject({ id: doctorId, decision: "APPROVED" });

  // attestation is required before the verify form submits
  await page.getByLabel("What you checked").fill("BMDC online register search");
  await page
    .getByRole("button", { name: "Mark BMDC registration verified" })
    .click();
  expect(posts).toHaveLength(1);

  await page.getByLabel(/I personally checked/).check();
  await page
    .getByRole("button", { name: "Mark BMDC registration verified" })
    .click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toMatchObject({
    id: doctorId,
    decision: "VERIFY",
    method: "MANUAL_BMDC_ONLINE_REGISTER",
    reference: "BMDC online register search",
    attestation: true,
  });
  await expect(
    page.getByText("Manually verified", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark BMDC registration verified" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve account" })).toHaveCount(0);
});
