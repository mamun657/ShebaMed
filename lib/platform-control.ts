import type { Db } from "mongodb";
import { z } from "zod";
import { AppError, audit } from "./security";

export const platformSettingsSchema = z.object({
  registrationEnabled: z.boolean(),
  loginEnabled: z.boolean(),
  maintenanceEnabled: z.boolean(),
  maintenanceMessage: z.string().trim().min(1).max(500).optional(),
  restorationTime: z.string().max(100).nullable().optional(),
  confirmation: z.literal(true).optional(),
});

export type PlatformSettings = {
  registrationEnabled: boolean;
  loginEnabled: boolean;
  maintenanceEnabled: boolean;
  maintenanceMessage: string;
  restorationTime: string | null;
  updatedBy: string | null;
  updatedAt: Date;
};

export const defaultPlatformSettings = (
  updatedAt = new Date(),
): PlatformSettings => ({
  registrationEnabled: true,
  loginEnabled: true,
  maintenanceEnabled: false,
  maintenanceMessage:
    "ShebaMed is temporarily undergoing scheduled maintenance. Please try again later.",
  restorationTime: null,
  updatedBy: null,
  updatedAt,
});

export async function getPlatformSettings(d: Db): Promise<PlatformSettings> {
  const settings = await d
    .collection("platform_settings")
    .findOne({ _id: "platform_access_control" as never });
  if (!settings) return defaultPlatformSettings();
  return {
    registrationEnabled: settings.registrationEnabled !== false,
    loginEnabled: settings.loginEnabled !== false,
    maintenanceEnabled: settings.maintenanceEnabled === true,
    maintenanceMessage:
      typeof settings.maintenanceMessage === "string"
        ? settings.maintenanceMessage
        : defaultPlatformSettings().maintenanceMessage,
    restorationTime:
      typeof settings.restorationTime === "string"
        ? settings.restorationTime
        : null,
    updatedBy:
      typeof settings.updatedBy === "string" ? settings.updatedBy : null,
    updatedAt:
      settings.updatedAt instanceof Date
        ? settings.updatedAt
        : new Date(0),
  };
}

export function assertLoginAllowed(
  settings: PlatformSettings,
  role: string,
) {
  if (role === "ADMIN") return;
  if (settings.maintenanceEnabled)
    throw new AppError(
      503,
      settings.maintenanceMessage ||
        "ShebaMed is temporarily undergoing scheduled maintenance.",
    );
  if (!settings.loginEnabled)
    throw new AppError(
      503,
      "ShebaMed login is temporarily unavailable. Please try again later.",
    );
}

export function assertRegistrationAllowed(settings: PlatformSettings) {
  if (settings.maintenanceEnabled)
    throw new AppError(
      503,
      "Public registration is unavailable while ShebaMed is in maintenance.",
    );
  if (!settings.registrationEnabled)
    throw new AppError(
      403,
      "New account registration is temporarily disabled.",
    );
}

export async function updatePlatformSettings(
  d: Db,
  adminId: string,
  input: unknown,
) {
  const body = platformSettingsSchema.parse(input);
  if (body.maintenanceEnabled && body.confirmation !== true)
    throw new AppError(400, "Confirm global maintenance before enabling it.");
  if (!body.loginEnabled && body.confirmation !== true)
    throw new AppError(400, "Confirm that non-admin login will be disabled.");

  const previous = await getPlatformSettings(d);
  const now = new Date();
  const settings: PlatformSettings = {
    registrationEnabled: body.registrationEnabled,
    loginEnabled: body.loginEnabled,
    maintenanceEnabled: body.maintenanceEnabled,
    maintenanceMessage:
      body.maintenanceMessage || previous.maintenanceMessage,
    restorationTime: body.restorationTime ?? null,
    updatedBy: adminId,
    updatedAt: now,
  };

  await d.collection("platform_settings").updateOne(
    { _id: "platform_access_control" as never },
    { $set: settings },
    { upsert: true },
  );

  const changes: Array<{ action: string }> = [];
  if (previous.registrationEnabled !== settings.registrationEnabled)
    changes.push({
      action: settings.registrationEnabled
        ? "REGISTRATION_ENABLED"
        : "REGISTRATION_DISABLED",
    });
  if (previous.loginEnabled !== settings.loginEnabled)
    changes.push({
      action: settings.loginEnabled ? "LOGIN_ENABLED" : "LOGIN_DISABLED",
    });
  if (previous.maintenanceEnabled !== settings.maintenanceEnabled)
    changes.push({
      action: settings.maintenanceEnabled
        ? "MAINTENANCE_ENABLED"
        : "MAINTENANCE_DISABLED",
    });
  if (previous.maintenanceMessage !== settings.maintenanceMessage)
    changes.push({ action: "MAINTENANCE_MESSAGE_CHANGED" });
  for (const change of changes)
    await audit(adminId, change.action, "platform_access_control");
  return settings;
}
