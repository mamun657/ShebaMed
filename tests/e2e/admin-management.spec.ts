import { expect, test } from "@playwright/test";

const admin = {
  _id: "65a000000000000000000140",
  name: "Synthetic Admin",
  role: "ADMIN",
};
const users = [
  {
    _id: "65a000000000000000000141",
    name: "Synthetic Patient",
    shebamedId: "SM-P-TEST001",
    phoneE164: "+8801711111111",
    role: "PATIENT",
    status: "ACTIVE",
    professionalStatus: null,
    createdAt: "2026-12-19T08:00:00.000Z",
    profile: { dateOfBirth: "1990-01-01", gender: "Other" },
  },
  {
    _id: "65a000000000000000000142",
    name: "Synthetic Doctor",
    shebamedId: "SM-D-TEST002",
    phoneE164: "+8801711111112",
    role: "DOCTOR",
    status: "ACTIVE",
    professionalStatus: "PENDING",
    createdAt: "2026-12-18T08:00:00.000Z",
    profile: {
      registrationNumber: "BMDC-SYNTH-42",
      specialization: "Synthetic medicine",
      workplace: "Synthetic hospital",
      credentialDetails: "Synthetic credentials",
      bmdcVerification: { status: "UNVERIFIED" },
    },
  },
  {
    _id: "65a000000000000000000143",
    name: "Synthetic Pharmacy",
    shebamedId: "SM-PH-TEST003",
    phoneE164: "+8801711111113",
    role: "PHARMACY",
    status: "ACTIVE",
    professionalStatus: "PENDING",
    createdAt: "2026-12-17T08:00:00.000Z",
    profile: {
      pharmacyName: "Synthetic Community Pharmacy",
      registrationNumber: "SYN-PH-42",
      address: "Synthetic address",
      credentialDetails: "Synthetic license",
    },
  },
];

test("admin review actions reflect independent states and hide duplicate actions", async ({
  page,
}) => {
  let doctorVerification = "UNVERIFIED";
  let doctorAccount = "APPROVED";
  const pharmacies = ["PENDING", "APPROVED", "REJECTED", "REOPENED"].map(
    (status, index) => ({
      ...users[2],
      _id: `65a00000000000000000015${index}`,
      name: `Synthetic Pharmacy ${status}`,
      professionalStatus: status,
      reviewedAt: status === "PENDING" ? null : "2026-12-18T08:00:00.000Z",
      reviewedBy: status === "PENDING" ? null : admin._id,
      reviewReason: status === "REJECTED" ? "Synthetic rejection reason" : null,
      events: [],
    }),
  );
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/me") {
      await route.fulfill({ json: { user: admin, profile: null } });
    } else if (url.pathname === "/api/auth/heartbeat") {
      await route.fulfill({ json: { lastSeenAt: new Date().toISOString() } });
    } else if (url.pathname === "/api/admin/users") {
      await route.fulfill({
        json: { users, total: users.length, page: 1, totalPages: 1 },
      });
    } else if (url.pathname === "/api/admin/doctors") {
      await route.fulfill({
        json: {
          doctors: [
            {
              ...users[1],
              professionalStatus: doctorAccount,
              bmdcStatus: doctorVerification,
              profile: {
                ...users[1].profile,
                bmdcVerification: { status: doctorVerification },
              },
              events: [],
            },
            {
              ...users[1],
              _id: "65a000000000000000000144",
              name: "Synthetic Verified Pending Doctor",
              professionalStatus: "PENDING",
              bmdcStatus: "VERIFIED",
              profile: {
                ...users[1].profile,
                bmdcVerification: {
                  status: "VERIFIED",
                  method: "MANUAL_BMDC_ONLINE_REGISTER",
                  reference: "Synthetic manual evidence",
                  decidedBy: admin._id,
                  decidedAt: "2026-12-18T08:00:00.000Z",
                },
              },
              events: [],
            },
          ],
        },
      });
    } else if (url.pathname === "/api/admin/pharmacies") {
      await route.fulfill({ json: { pharmacies } });
    } else if (url.pathname === "/api/admin/review") {
      doctorAccount = String(route.request().postDataJSON()?.decision);
      await route.fulfill({ json: { ok: true } });
    } else if (url.pathname === "/api/admin/doctor-verification") {
      doctorVerification = "VERIFIED";
      await route.fulfill({ json: { ok: true } });
    } else {
      await route.fulfill({ json: {} });
    }
  });

  await page.goto("/admin/doctors");
  const unverifiedAccountApproved = page.locator(".doctor-review").filter({
    hasText: "Synthetic Doctor",
  });
  await expect(unverifiedAccountApproved.getByText("Account: approved")).toBeVisible();
  await expect(
    unverifiedAccountApproved.getByRole("button", { name: "Approve account" }),
  ).toHaveCount(0);
  await expect(
    unverifiedAccountApproved.getByRole("button", {
      name: "Mark BMDC registration verified",
    }),
  ).toBeVisible();
  await expect(
    unverifiedAccountApproved.getByText(/Telemedicine remains unavailable/),
  ).toBeVisible();

  const verifiedPending = page.locator(".doctor-review").filter({
    hasText: "Synthetic Verified Pending Doctor",
  });
  await expect(
    verifiedPending.getByRole("button", { name: "Approve account" }),
  ).toBeVisible();
  await expect(
    verifiedPending.getByRole("button", {
      name: "Mark BMDC registration verified",
    }),
  ).toHaveCount(0);

  await page.goto("/admin/pharmacies");
  const approved = page.locator(".doctor-review").filter({
    hasText: "Synthetic Pharmacy APPROVED",
  });
  await expect(approved.getByText("Approved", { exact: true })).toBeVisible();
  await expect(approved.getByRole("button", { name: "Approve" })).toHaveCount(0);
  const rejected = page.locator(".doctor-review").filter({
    hasText: "Synthetic Pharmacy REJECTED",
  });
  await expect(rejected.locator(".notice")).toContainText(
    "Synthetic rejection reason",
  );
  await expect(rejected.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(rejected.getByText("Reopen pharmacy review")).toBeVisible();

  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Registered accounts" })).toBeVisible();
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    if (width <= 900) {
      await expect(page.locator(".admin-user-cards")).toBeVisible();
      await expect(page.locator(".admin-users-table")).toBeHidden();
      await expect(page.locator(".admin-user-card").first().getByText("+8801711111111", { exact: true })).toBeVisible();
      await expect(page.locator(".admin-user-card").first().getByRole("button", { name: "Copy phone number" })).toBeVisible();
    } else {
      await expect(page.locator(".admin-user-cards")).toBeHidden();
      await expect(page.locator(".admin-users-table")).toBeVisible();
      await expect(page.locator(".admin-users-table tbody tr").first().getByText("+8801711111111", { exact: true })).toBeVisible();
      await expect(page.locator(".admin-users-table tbody tr").first().getByRole("button", { name: "Copy phone number" })).toBeVisible();
    }
    const actions = page.locator(
      width <= 900
        ? ".admin-user-card .admin-user-actions > summary"
        : ".admin-users-table .admin-user-actions > summary",
    ).first();
    await actions.click();
    const detailsAction = page.getByRole("button", { name: "View details" }).first();
    await expect(detailsAction).toBeVisible();
    const rect = await detailsAction.boundingBox();
    expect(rect).not.toBeNull();
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(width + 1);
    await page.screenshot({
      path: `test-results/admin-users-${test.info().project.name}-${width}.png`,
      fullPage: true,
    });
    await actions.click();
  }
});
