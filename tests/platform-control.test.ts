import { beforeAll, describe, expect, it } from "vitest";
import { ObjectId, type Db } from "mongodb";
import {
  assertLoginAllowed,
  assertRegistrationAllowed,
  defaultPlatformSettings,
  getPlatformSettings,
  platformSettingsSchema,
  updatePlatformSettings,
} from "../lib/platform-control";

beforeAll(() => {
  process.env.AUTH_SECRET = "synthetic-test-secret-with-at-least-32-characters";
});

describe("platform access control", () => {
  it("validates platform settings", () => {
    expect(
      platformSettingsSchema.safeParse({
        registrationEnabled: true,
        loginEnabled: true,
        maintenanceEnabled: false,
      }).success,
    ).toBe(true);
  });

  it("preserves administrator access during maintenance", () => {
    const settings = {
      ...defaultPlatformSettings(),
      maintenanceEnabled: true,
      loginEnabled: false,
    };
    expect(() => assertLoginAllowed(settings, "ADMIN")).not.toThrow();
    expect(() => assertLoginAllowed(settings, "PATIENT")).toThrow(
      "temporarily undergoing scheduled maintenance",
    );
  });

  it("blocks all public registration in maintenance or disabled mode", () => {
    expect(() =>
      assertRegistrationAllowed({
        ...defaultPlatformSettings(),
        registrationEnabled: false,
      }),
    ).toThrow("temporarily disabled");
  });

  it("returns safe defaults when no settings document exists", async () => {
    const d = {
      collection: () => ({
        findOne: async () => null,
      }),
    } as unknown as Db;
    await expect(getPlatformSettings(d)).resolves.toMatchObject({
      registrationEnabled: true,
      loginEnabled: true,
      maintenanceEnabled: false,
    });
  });

  it("requires confirmation for maintenance and login disable", async () => {
    const d = {
      collection: () => ({
        findOne: async () => null,
        updateOne: async () => ({ acknowledged: true }),
      }),
    } as unknown as Db;
    await expect(
      updatePlatformSettings(d, new ObjectId().toString(), {
        registrationEnabled: true,
        loginEnabled: false,
        maintenanceEnabled: false,
      }),
    ).rejects.toThrow("Confirm");
  });
});
