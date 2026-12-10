import { ObjectId, type Db, type Document } from "mongodb";
import { AppError } from "./security";
import { addDays, missedAfterMinutes, notificationUrl, todayIn, type NotificationKind, type StoredMedicine } from "./medadhere";
import { ensureDoseEvents, getPreferences } from "./medadhere-service";
import { sendWebPush, vapidConfig, type VapidConfig } from "./web-push";

const minute = 60 * 1000;
export const pushRetryDelaysMinutes = [1, 5, 15] as const;

export interface DispatchResult {
  created: number;
  pushSent: number;
  pushFailed: number;
  retried: number;
}

export interface PushDeliveryOptions {
  config?: VapidConfig | null;
  fetcher?: typeof fetch;
}

export function reminderDueAt(event: { scheduledAt: Date; snoozedUntil?: Date | null }, leadMinutes: number) {
  if (event.snoozedUntil) return new Date(event.snoozedUntil);
  return new Date(new Date(event.scheduledAt).getTime() - leadMinutes * minute);
}

export function medicineLabel(medicine: StoredMedicine | undefined, time: string) {
  if (!medicine) return null;
  return [`${medicine.name} ${medicine.strength}`.trim(), medicine.dosage, time].filter(Boolean).join(" · ");
}

export function reminderContent(
  medicine: StoredMedicine | undefined,
  time: string,
  showNames: boolean,
  kind: NotificationKind = "DOSE_DUE",
) {
  const detail = medicineLabel(medicine, time);
  if (kind === "DOSE_UPCOMING")
    return {
      title: "You have an upcoming medication reminder.",
      body: showNames && detail ? detail : `A scheduled dose is due at ${time}.`,
    };
  return {
    title: "It's time for your medication!",
    body: showNames && detail ? detail : "Your scheduled dose is due now.",
  };
}

export function nextRetryAt(attempts: number, now: Date) {
  const delay = pushRetryDelaysMinutes[attempts - 1];
  return delay === undefined ? null : new Date(now.getTime() + delay * minute);
}

export function pushPayload(notification: Document, snoozeMinutes: number) {
  return JSON.stringify({
    title: notification.title,
    body: notification.body,
    tag: `shebamed-${notification._id}`,
    url: notification.url,
    notificationId: String(notification._id),
    doseId: notification.doseEventId ?? null,
    snoozable: notification.kind !== "TEST" && !!notification.doseEventId,
    snoozeMinutes,
    kind: notification.kind,
  });
}

async function deliverPush(
  d: Db,
  notification: Document,
  subscriptions: Document[],
  snoozeMinutes: number,
  config: VapidConfig,
  fetcher: typeof fetch | undefined,
) {
  const sent: string[] = [];
  const failed: string[] = [];
  const expired: string[] = [];
  const payload = pushPayload(notification, snoozeMinutes);
  for (const subscription of subscriptions) {
    const id = String(subscription._id);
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
      .updateMany({ _id: { $in: sent.map((id) => new ObjectId(id)) } }, { $set: { lastDeliveredAt: new Date() } });
  return { sent, failed, expired };
}

function webPushChannels(outcome: { sent: string[]; failed: string[]; expired: string[] }) {
  return [
    ...outcome.sent.map(() => ({ channel: "WEB_PUSH", status: "SENT" })),
    ...outcome.failed.map(() => ({ channel: "WEB_PUSH", status: "FAILED" })),
    ...outcome.expired.map(() => ({ channel: "WEB_PUSH", status: "EXPIRED" })),
  ];
}

export async function pushNotification(
  d: Db,
  notification: Document,
  snoozeMinutes: number,
  options: PushDeliveryOptions = {},
  now = new Date(),
) {
  const config = options.config === undefined ? vapidConfig() : options.config;
  if (!config) return { sent: 0, failed: 0, expired: 0, devices: 0, channels: [{ channel: "WEB_PUSH", status: "NOT_CONFIGURED" }] };
  const subscriptions = await d.collection("medication_push_subscriptions").find({ patientId: notification.patientId }).toArray();
  if (!subscriptions.length) return { sent: 0, failed: 0, expired: 0, devices: 0, channels: [{ channel: "WEB_PUSH", status: "NO_DEVICE" }] };
  const outcome = await deliverPush(d, notification, subscriptions, snoozeMinutes, config, options.fetcher);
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
    sent: outcome.sent.length,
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
    const outcome = await deliverPush(d, claimed, subscriptions, preferences.defaultSnoozeMinutes, config, fetcher);
    const attempts = (claimed.push?.attempts ?? 1) + 1;
    const retryAt = outcome.failed.length ? nextRetryAt(attempts, now) : null;
    result.retried += 1;
    result.pushSent += outcome.sent.length;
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
  const result: DispatchResult = { created: 0, pushSent: 0, pushFailed: 0, retried: 0 };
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
      const kind: NotificationKind = !event.snoozedUntil && due < new Date(event.scheduledAt) ? "DOSE_UPCOMING" : "DOSE_DUE";
      const medicine = (plan.medicines as StoredMedicine[]).find((item) => item.id === event.medicineId);
      const content = reminderContent(medicine, event.scheduledTime, preferences.showMedicineNames, kind);
      const notification: Document = {
        key: `${event._id}:${attempt}`,
        kind,
        patientId,
        doseEventId: String(event._id),
        planId: event.planId,
        attempt,
        ...content,
        medicineLabel: medicineLabel(medicine, event.scheduledTime),
        scheduledAt: event.scheduledAt,
        scheduledDate: event.scheduledDate,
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
  const devices = await d.collection("medication_push_subscriptions").countDocuments({ patientId });
  if (!devices) throw new AppError(409, "Turn on push notifications on this device first.");
  const notification: Document = {
    key: `test:${patientId}:${Math.floor(now.getTime() / (30 * 1000))}`,
    kind: "TEST",
    patientId,
    doseEventId: null,
    planId: null,
    attempt: 0,
    title: "ShebaMed notifications are on",
    body: "Medication reminders will appear like this on this device.",
    medicineLabel: null,
    scheduledAt: null,
    scheduledDate: null,
    url: "/patient/medications?tab=reminders",
    createdAt: now,
    readAt: null,
    clearedAt: null,
    pushRetryAt: null,
    channels: [{ channel: "IN_APP", status: "DELIVERED" }],
  };
  try {
    notification._id = (await d.collection("medication_notifications").insertOne(notification)).insertedId;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new AppError(429, "A test notification was just sent. Wait a moment and try again.");
    throw error;
  }
  const preferences = await getPreferences(d, patientId);
  const outcome = await pushNotification(d, notification, preferences.defaultSnoozeMinutes, { config, fetcher: options.fetcher }, now);
  await d.collection("medication_notifications").updateOne({ _id: notification._id }, { $push: { channels: { $each: outcome.channels } } } as Document);
  return { sent: outcome.sent, failed: outcome.failed, expired: outcome.expired, devices: outcome.devices };
}
