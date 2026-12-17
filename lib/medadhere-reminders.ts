import { ObjectId, type Db, type Document } from "mongodb";
import { AppError } from "./security";
import {
  addDays,
  missedAfterMinutes,
  notificationUrl,
  pushSubscriptionSchema,
  todayIn,
  type NotificationKind,
  type StoredMedicine,
} from "./medadhere";
import { endpointHash, ensureDoseEvents, getPreferences } from "./medadhere-service";
import { sendWebPush, vapidConfig, type VapidConfig } from "./web-push";

const minute = 60 * 1000;
export const pushRetryDelaysMinutes = [1, 5, 15] as const;
export const pushSnoozeMinutes = 10;

export interface DispatchResult {
  created: number;
  pushAccepted: number;
  pushFailed: number;
  retried: number;
}

export interface PushDeliveryOptions {
  config?: VapidConfig | null;
  fetcher?: typeof fetch;
  targetEndpoint?: string;
}

type PushLocale = "en" | "bn";

export function reminderDueAt(event: { scheduledAt: Date; snoozedUntil?: Date | null }, leadMinutes: number) {
  if (event.snoozedUntil) return new Date(event.snoozedUntil);
  return new Date(new Date(event.scheduledAt).getTime() - leadMinutes * minute);
}

export function medicineLabel(medicine: StoredMedicine | undefined, time: string) {
  if (!medicine) return null;
  return [`${medicine.name} ${medicine.strength}`.trim(), medicine.dosage, time].filter(Boolean).join(" · ");
}

function reminderTime(time: string, locale: PushLocale) {
  const [hour, minuteValue] = time.split(":").map(Number);
  return new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2000, 0, 1, hour, minuteValue)));
}

export function reminderContent(
  medicine: StoredMedicine | undefined,
  time: string,
  showNames: boolean,
  kind: NotificationKind = "DOSE_DUE",
  locale: PushLocale = "en",
) {
  const clock = reminderTime(time, locale);
  const title = locale === "bn" ? "ShebaMed - ওষুধের রিমাইন্ডার" : "ShebaMed - Medication Reminder";
  const name = medicine ? `${medicine.name} ${medicine.strength}`.trim() : "";
  if (showNames && name)
    return { title, body: locale === "bn" ? `${name} খাওয়ার সময় হয়েছে ${clock}-এ।` : `Time to take ${name} at ${clock}.` };
  if (kind === "DOSE_UPCOMING")
    return {
      title,
      body: locale === "bn" ? `আপনার নির্ধারিত ওষুধ ${clock}-এ খেতে হবে।` : `Your scheduled medicine is due at ${clock}.`,
    };
  return {
    title,
    body: locale === "bn" ? "আপনার নির্ধারিত ওষুধ খাওয়ার সময় হয়েছে।" : "It is time for your scheduled medicine.",
  };
}

function localizedNotificationContent(notification: Document, locale: PushLocale) {
  if (notification.kind === "TEST")
    return {
      title: locale === "bn" ? "ShebaMed - ওষুধের রিমাইন্ডার" : "ShebaMed - Medication Reminder",
      body:
        locale === "bn"
          ? "এই ডিভাইসে নোটিফিকেশন চালু আছে।"
          : "Notifications are working on this device.",
    };
  const medicine =
    notification.medicineName != null
      ? ({ name: notification.medicineName, strength: notification.medicineStrength ?? "" } as StoredMedicine)
      : undefined;
  return reminderContent(
    medicine,
    notification.scheduledTime ?? "00:00",
    notification.showNames === true,
    (notification.kind as NotificationKind) ?? "DOSE_DUE",
    locale,
  );
}

export function reminderKind(event: { scheduledAt: Date | string; snoozedUntil?: Date | string | null }, now = new Date()): NotificationKind {
  if (!event.snoozedUntil && now.getTime() < new Date(event.scheduledAt).getTime()) return "DOSE_UPCOMING";
  return "DOSE_DUE";
}

export function nextRetryAt(attempts: number, now: Date) {
  const delay = pushRetryDelaysMinutes[attempts - 1];
  return delay === undefined ? null : new Date(now.getTime() + delay * minute);
}

export function pushPayload(notification: Document, locale: PushLocale = "en") {
  const content = localizedNotificationContent(notification, locale);
  const doseId = notification.doseEventId ?? null;
  return JSON.stringify({
    title: content.title,
    body: content.body,
    tag: notification.kind === "TEST" || !doseId ? "shebamed-test" : `shebamed-dose-${doseId}`,
    renotify: true,
    url: notification.url,
    notificationId: String(notification._id),
    doseId,
    snoozable: notification.kind !== "TEST" && !!doseId,
    locale,
    actions: {
      open: locale === "bn" ? "ShebaMed খুলুন" : "Open ShebaMed",
      snooze: locale === "bn" ? "১০ মিনিট পরে মনে করান" : "Snooze 10 minutes",
    },
  });
}

async function deliverPush(
  d: Db,
  notification: Document,
  subscriptions: Document[],
  config: VapidConfig,
  fetcher: typeof fetch | undefined,
) {
  const sent: string[] = [];
  const failed: string[] = [];
  const expired: string[] = [];
  for (const subscription of subscriptions) {
    const id = String(subscription._id);
    const locale: PushLocale = subscription.locale === "bn" ? "bn" : "en";
    const payload = pushPayload(notification, locale);
    try {
      const outcome = await sendWebPush({ endpoint: subscription.endpoint, keys: subscription.keys }, payload, config, fetcher);
      if (outcome.ok) sent.push(id);
      else if (outcome.expired) expired.push(id);
      else failed.push(id);
    } catch {
      failed.push(id);
    }
  }
  if (expired.length)
    await d.collection("medication_push_subscriptions").deleteMany({ _id: { $in: expired.map((id) => new ObjectId(id)) } });
  if (sent.length)
    await d
      .collection("medication_push_subscriptions")
      .updateMany(
        { _id: { $in: sent.map((id) => new ObjectId(id)) } },
        { $set: { lastPushServiceAcceptedAt: new Date() } },
      );
  return { sent, failed, expired };
}

function webPushChannels(outcome: { sent: string[]; failed: string[]; expired: string[] }) {
  return [
    ...outcome.sent.map(() => ({ channel: "WEB_PUSH", status: "PUSH_SERVICE_ACCEPTED" })),
    ...outcome.failed.map(() => ({ channel: "WEB_PUSH", status: "FAILED" })),
    ...outcome.expired.map(() => ({ channel: "WEB_PUSH", status: "EXPIRED" })),
  ];
}

export async function pushNotification(
  d: Db,
  notification: Document,
  options: PushDeliveryOptions = {},
  now = new Date(),
) {
  const config = options.config === undefined ? vapidConfig() : options.config;
  if (!config)
    return {
      acceptedByPushService: 0,
      failed: 0,
      expired: 0,
      devices: 0,
      channels: [{ channel: "WEB_PUSH", status: "NOT_CONFIGURED" }],
    };
  const subscriptions = await d
    .collection("medication_push_subscriptions")
    .find({
      patientId: notification.patientId,
      ...(options.targetEndpoint ? { endpointHash: endpointHash(options.targetEndpoint) } : {}),
    })
    .toArray();
  if (!subscriptions.length)
    return {
      acceptedByPushService: 0,
      failed: 0,
      expired: 0,
      devices: 0,
      channels: [{ channel: "WEB_PUSH", status: "NO_DEVICE" }],
    };
  const outcome = await deliverPush(d, notification, subscriptions, config, options.fetcher);
  const retryAt = outcome.failed.length ? nextRetryAt(1, now) : null;
  await d.collection("medication_notifications").updateOne(
    { _id: notification._id },
    {
      $set: {
        push: { attempts: 1, pending: outcome.failed, retryAt, lastAttemptAt: now },
        pushRetryAt: retryAt,
      },
    },
  );
  return {
    acceptedByPushService: outcome.sent.length,
    failed: outcome.failed.length,
    expired: outcome.expired.length,
    devices: subscriptions.length,
    channels: webPushChannels(outcome),
  };
}

async function retryFailedPushes(d: Db, now: Date, config: VapidConfig, fetcher: typeof fetch | undefined, result: DispatchResult) {
  for (let index = 0; index < 100; index++) {
    const claimed = await d.collection("medication_notifications").findOneAndUpdate(
      {
        "push.pending.0": { $exists: true },
        $and: [
          {
            $or: [
              { pushRetryAt: { $lte: now } },
              { "push.retryAt": { $lte: now } },
              { pushLeaseUntil: { $lte: now } },
              { pushLeaseUntil: { $exists: false }, pushRetryAt: null },
            ],
          },
          {
            $or: [{ pushLeaseUntil: { $exists: false } }, { pushLeaseUntil: null }, { pushLeaseUntil: { $lte: now } }],
          },
        ],
      },
      { $set: { pushRetryAt: null, pushLeaseUntil: new Date(now.getTime() + 5 * minute) } },
      { sort: { pushRetryAt: 1 }, returnDocument: "before" },
    );
    if (!claimed) return;
    const pending = ((claimed.push?.pending ?? []) as string[]).filter((id) => ObjectId.isValid(id));
    if (!pending.length) {
      await d.collection("medication_notifications").updateOne(
        { _id: claimed._id },
        { $set: { pushLeaseUntil: null, pushRetryAt: null } },
      );
      continue;
    }
    if (claimed.doseEventId) {
      const dose = await d.collection("medication_dose_events").findOne({ _id: new ObjectId(String(claimed.doseEventId)), patientId: claimed.patientId });
      if (!dose || dose.status !== "PENDING") {
        await d.collection("medication_notifications").updateOne(
          { _id: claimed._id },
          { $set: { "push.pending": [], "push.retryAt": null, pushRetryAt: null, pushLeaseUntil: null } },
        );
        continue;
      }
    }
    const preferences = await getPreferences(d, claimed.patientId);
    if (!preferences.webPush) {
      await d.collection("medication_notifications").updateOne(
        { _id: claimed._id },
        { $set: { "push.pending": [], "push.retryAt": null, pushRetryAt: null, pushLeaseUntil: null } },
      );
      continue;
    }
    const subscriptions = await d
      .collection("medication_push_subscriptions")
      .find({ _id: { $in: pending.map((id) => new ObjectId(id)) }, patientId: claimed.patientId })
      .toArray();
    const outcome = await deliverPush(d, claimed, subscriptions, config, fetcher);
    const attempts = (claimed.push?.attempts ?? 1) + 1;
    const retryAt = outcome.failed.length ? nextRetryAt(attempts, now) : null;
    result.retried += 1;
    result.pushAccepted += outcome.sent.length;
    result.pushFailed += outcome.failed.length + outcome.expired.length;
    await d.collection("medication_notifications").updateOne(
      { _id: claimed._id },
      {
        $set: {
          push: { attempts, pending: retryAt ? outcome.failed : [], retryAt, lastAttemptAt: now },
          pushRetryAt: retryAt,
          pushLeaseUntil: null,
        },
        $push: { channels: { $each: webPushChannels(outcome).map((item) => ({ ...item, retry: attempts })) } },
      } as Document,
    );
  }
}

export async function dispatchDueReminders(d: Db, now = new Date(), options: PushDeliveryOptions = {}): Promise<DispatchResult> {
  const config = options.config === undefined ? vapidConfig() : options.config;
  const result: DispatchResult = { created: 0, pushAccepted: 0, pushFailed: 0, retried: 0 };
  const patientIds = (await d.collection("medication_plans").distinct("patientId", { status: "ACTIVE" })) as string[];
  for (const patientId of patientIds) {
    const preferences = await getPreferences(d, patientId);
    if (!preferences.inApp && !preferences.webPush) continue;
    const pushSubscriptions =
      preferences.webPush && config
        ? await d.collection("medication_push_subscriptions").find({ patientId }).project({ _id: 1 }).toArray()
        : [];
    const pendingPushSubscriptionIds = pushSubscriptions.map((subscription) => String(subscription._id));
    const today = todayIn(preferences.timezone, now);
    await ensureDoseEvents(d, patientId, addDays(today, -1), addDays(today, 1), now);
    const candidates = await d
      .collection("medication_dose_events")
      .find({
        patientId,
        status: "PENDING",
        prn: { $ne: true },
        $or: [
          { scheduledAt: { $gte: new Date(now.getTime() - missedAfterMinutes * minute), $lte: new Date(now.getTime() + 15 * minute) } },
          { snoozedUntil: { $gte: new Date(now.getTime() - missedAfterMinutes * minute), $lte: now } },
        ],
      })
      .limit(200)
      .toArray();
    if (!candidates.length) continue;
    const planIds = [...new Set(candidates.map((event) => event.planId))].map((id) => new ObjectId(id));
    const plans = new Map(
      (await d.collection("medication_plans").find({ _id: { $in: planIds }, patientId, status: "ACTIVE" }).toArray()).map(
        (plan) => [String(plan._id), plan] as const,
      ),
    );
    for (const event of candidates) {
      const plan = plans.get(event.planId);
      if (!plan) continue;
      const due = reminderDueAt(event as never, preferences.leadMinutes);
      if (due > now || now.getTime() - due.getTime() > missedAfterMinutes * minute) continue;
      const attempt = event.snoozedUntil ? event.snoozeCount ?? 0 : 0;
      const kind = reminderKind(event as never, now);
      const medicine = (plan.medicines as StoredMedicine[]).find((item) => item.id === event.medicineId);
      const content = reminderContent(medicine, event.scheduledTime, preferences.showMedicineNames, kind, "en");
      const notification: Document = {
        key: `${event._id}:${attempt}`,
        kind,
        patientId,
        doseEventId: String(event._id),
        planId: event.planId,
        attempt,
        ...content,
        medicineLabel: medicineLabel(medicine, event.scheduledTime),
        medicineName: medicine?.name ?? null,
        medicineStrength: medicine?.strength ?? null,
        showNames: preferences.showMedicineNames,
        scheduledAt: event.scheduledAt,
        scheduledDate: event.scheduledDate,
        scheduledTime: event.scheduledTime,
        url: notificationUrl(event.scheduledDate, String(event._id)),
        createdAt: now,
        readAt: preferences.inApp ? null : now,
        clearedAt: null,
        pushRetryAt: pendingPushSubscriptionIds.length ? now : null,
        pushLeaseUntil: null,
        push: { attempts: 0, pending: pendingPushSubscriptionIds, retryAt: pendingPushSubscriptionIds.length ? now : null, lastAttemptAt: null },
        channels: [] as { channel: string; status: string }[],
      };
      try {
        const inserted = await d.collection("medication_notifications").insertOne(notification);
        notification._id = inserted.insertedId;
      } catch (error) {
        if ((error as { code?: number }).code === 11000) continue;
        throw error;
      }
      result.created += 1;
      const channels: { channel: string; status: string }[] = [];
      if (preferences.inApp) channels.push({ channel: "IN_APP", status: "DELIVERED" });
      if (preferences.webPush && !config) channels.push({ channel: "WEB_PUSH", status: "NOT_CONFIGURED" });
      else if (preferences.webPush && !pendingPushSubscriptionIds.length) channels.push({ channel: "WEB_PUSH", status: "NO_DEVICE" });
      await d.collection("medication_notifications").updateOne({ _id: notification._id }, { $push: { channels: { $each: channels } } } as Document);
    }
  }
  if (config) await retryFailedPushes(d, now, config, options.fetcher, result);
  return result;
}

export async function sendTestNotification(d: Db, patientId: string, now = new Date(), options: PushDeliveryOptions = {}) {
  const config = options.config === undefined ? vapidConfig() : options.config;
  if (!config) throw new AppError(409, "Web push reminders are not configured on this server.");
  if (!options.targetEndpoint) throw new AppError(400, "Select a device subscription before sending a test notification.");
  const subscription = await d.collection("medication_push_subscriptions").findOne({
    patientId,
    endpointHash: endpointHash(options.targetEndpoint),
  });
  if (!subscription)
    throw new AppError(409, "This browser is not registered for push. Turn on reminders on this device first.");
  const target = pushSubscriptionSchema.safeParse(subscription);
  if (!target.success) throw new AppError(409, "This device's stored push registration is invalid. Turn reminders off and on again.");
  const locale: PushLocale = subscription.locale === "bn" ? "bn" : "en";
  const payload = JSON.stringify({
    title: locale === "bn" ? "ShebaMed - ওষুধের রিমাইন্ডার" : "ShebaMed - Medication Reminder",
    body: locale === "bn" ? "এই ডিভাইসে নোটিফিকেশন চালু আছে।" : "Notifications are working on this device.",
    tag: "shebamed-test",
    renotify: false,
    url: "/patient/medications?tab=today",
    doseId: null,
    snoozable: false,
    locale,
  });
  let outcome;
  try {
    outcome = await sendWebPush(target.data, payload, config, options.fetcher);
  } catch (error) {
    return {
      acceptedByPushService: 0,
      failed: 1,
      expired: 0,
      devices: 1,
      providerError: error instanceof Error ? error.name : "UnknownError",
    };
  }
  const expired = !outcome.ok && outcome.expired;
  if (outcome.ok) {
    try {
      await d.collection("medication_push_subscriptions").updateOne(
        { _id: subscription._id, patientId },
        { $set: { lastPushServiceAcceptedAt: now } },
      );
    } catch (error) {
      console.error(JSON.stringify({
        event: "push_acceptance_timestamp_update_failed",
        errorName: error instanceof Error ? error.name : "UnknownError",
      }));
      return {
        acceptedByPushService: 1,
        failed: 0,
        expired: 0,
        devices: 1,
        providerStatus: outcome.status,
        acceptedAt: now.toISOString(),
        acceptanceTimestampPersisted: false,
      };
    }
  } else if (expired) {
    try {
      await d.collection("medication_push_subscriptions").deleteOne({ _id: subscription._id, patientId });
    } catch (error) {
      console.error(JSON.stringify({
        event: "expired_push_subscription_removal_failed",
        errorName: error instanceof Error ? error.name : "UnknownError",
      }));
    }
  }
  return {
    acceptedByPushService: outcome.ok ? 1 : 0,
    failed: outcome.ok || expired ? 0 : 1,
    expired: expired ? 1 : 0,
    devices: 1,
    providerStatus: outcome.status,
    acceptedAt: outcome.ok ? now.toISOString() : null,
  };
}
