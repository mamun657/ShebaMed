import { z } from "zod";
import type { Db, Document } from "mongodb";
import { AppError, audit, rateLimit } from "./security";
import { isValidDate, planActions, recordableDoseStatuses } from "./medadhere";
import {
  addPushSubscription,
  adherence,
  changePlanStatus,
  clearNotifications,
  createPlan,
  doseHistory,
  eligiblePrescriptions,
  getSchedule,
  hasPushSubscription,
  listNotifications,
  listPlans,
  markNotificationsRead,
  overview,
  recordDose,
  recordPrnDose,
  reminderSettings,
  removePushSubscription,
  savePreferences,
  snoozeDose,
  updatePlan,
} from "./medadhere-service";
import { sendTestNotification } from "./medadhere-reminders";

export interface MedAdhereRequest {
  method: string;
  path: string[];
  searchParams: URLSearchParams;
  headers: Headers;
  read: () => Promise<unknown>;
}

export interface MedAdhereResponse {
  data: unknown;
  status?: number;
}

const requestIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/);

function requestId(headers: Headers) {
  const value = headers.get("idempotency-key");
  if (!value) return null;
  const parsed = requestIdSchema.safeParse(value);
  if (!parsed.success) throw new AppError(400, "Invalid request identifier");
  return parsed.data;
}

function dateParam(value: string | null, label: string) {
  if (value === null) return null;
  if (!isValidDate(value)) throw new AppError(400, `Invalid ${label}`);
  return value;
}

async function readOptional(request: MedAdhereRequest) {
  const body = await request.read().catch(() => ({}));
  return body ?? {};
}

export async function handleMedAdhere(
  d: Db,
  user: Document,
  request: MedAdhereRequest,
): Promise<MedAdhereResponse> {
  if (user.role !== "PATIENT") throw new AppError(403, "Patient account required");
  const patientId = String(user._id);
  const { method, searchParams } = request;
  const [, resource, id, action] = request.path;
  if (method !== "GET") await rateLimit(`medadhere:${patientId}`, 120, 5);

  if (resource === "overview" && method === "GET" && !id) return { data: await overview(d, patientId) };
  if (resource === "schedule" && method === "GET" && !id)
    return {
      data: await getSchedule(
        d,
        patientId,
        dateParam(searchParams.get("date"), "date"),
        new Date(),
        searchParams.get("includeUpcoming") === "1",
      ),
    };

  if (resource === "plans" && !id) {
    if (method === "GET") return { data: { plans: await listPlans(d, patientId) } };
    if (method === "POST") {
      const result = await createPlan(d, patientId, await request.read(), requestId(request.headers));
      if (result.created) await audit(patientId, "MEDICATION_PLAN_CREATED", result.plan.id);
      return { data: { plan: result.plan }, status: result.created ? 201 : 200 };
    }
  }
  if (resource === "plans" && id && !action && method === "PUT") {
    const plan = await updatePlan(d, patientId, id, await request.read());
    await audit(patientId, "MEDICATION_PLAN_UPDATED", plan.id);
    return { data: { plan } };
  }
  if (resource === "plans" && id && action === "status" && method === "POST") {
    const body = z.object({ action: z.enum(planActions) }).parse(await request.read());
    const result = await changePlanStatus(d, patientId, id, body.action);
    if (result.changed) await audit(patientId, `MEDICATION_PLAN_${result.plan.status}`, result.plan.id);
    return { data: { plan: result.plan } };
  }

  if (resource === "doses" && id && action === "status" && method === "POST") {
    const body = z
      .object({ status: z.enum(recordableDoseStatuses), notes: z.string().trim().max(300).default("") })
      .parse(await request.read());
    const dose = await recordDose(d, patientId, id, body.status, body.notes, new Date(), requestId(request.headers));
    await audit(patientId, `MEDICATION_DOSE_${body.status}`, dose.id);
    return { data: { dose } };
  }
  if (resource === "doses" && id && action === "snooze" && method === "POST") {
    const body = z.object({ minutes: z.union([z.literal(10), z.literal(30), z.literal(60)], { error: "Choose a supported snooze duration." }) }).parse(await request.read());
    const dose = await snoozeDose(d, patientId, id, body.minutes, new Date(), requestId(request.headers));
    await audit(patientId, "MEDICATION_DOSE_SNOOZED", dose.id);
    return { data: { dose } };
  }
  if (resource === "prn" && !id && method === "POST") {
    const body = z
      .object({ planId: z.string().regex(/^[a-f0-9]{24}$/), medicineId: z.string().regex(/^[a-f0-9]{24}$/) })
      .parse(await request.read());
    const dose = await recordPrnDose(d, patientId, body.planId, body.medicineId, requestId(request.headers));
    await audit(patientId, "MEDICATION_PRN_TAKEN", dose.id);
    return { data: { dose }, status: 201 };
  }

  if (resource === "history" && method === "GET" && !id) {
    const to = dateParam(searchParams.get("to"), "end date");
    const from = dateParam(searchParams.get("from"), "start date");
    if (!from || !to) throw new AppError(400, "Choose a valid date range.");
    return { data: { doses: await doseHistory(d, patientId, from, to) } };
  }
  if (resource === "adherence" && method === "GET" && !id) {
    const days = Number(searchParams.get("days") || 7);
    if (![7, 30, 90].includes(days)) throw new AppError(400, "Choose 7, 30, or 90 days.");
    return { data: await adherence(d, patientId, days) };
  }
  if (resource === "prescriptions" && method === "GET" && !id)
    return { data: { prescriptions: await eligiblePrescriptions(d, patientId) } };

  if (resource === "reminders" && !id) {
    if (method === "GET") return { data: await reminderSettings(d, patientId) };
    if (method === "PUT") {
      await savePreferences(d, patientId, await request.read());
      await audit(patientId, "MEDICATION_REMINDERS_UPDATED", patientId);
      return { data: await reminderSettings(d, patientId) };
    }
  }
  if (resource === "push-subscriptions" && !id) {
    if (method === "POST") {
      const result = await addPushSubscription(d, patientId, await request.read(), request.headers.get("user-agent") ?? "");
      await audit(patientId, "MEDICATION_PUSH_SUBSCRIBED", patientId);
      return { data: result, status: 201 };
    }
    if (method === "DELETE") {
      const result = await removePushSubscription(d, patientId, await request.read());
      await audit(patientId, "MEDICATION_PUSH_UNSUBSCRIBED", patientId);
      return { data: result };
    }
  }
  if (resource === "push-subscriptions" && id === "check" && !action && method === "POST") {
    const body = z.object({ endpoint: z.string().url().max(2048) }).strict().parse(await request.read());
    return { data: { registered: await hasPushSubscription(d, patientId, body.endpoint) } };
  }
  if (resource === "push-subscriptions" && id === "test" && !action && method === "POST") {
    await rateLimit(`medadhere-push-test:${patientId}`, 6, 10);
    const body = z.object({ endpoint: z.string().url().max(2048) }).strict().parse(await request.read());
    const result = await sendTestNotification(d, patientId, new Date(), { targetEndpoint: body.endpoint });
    await audit(patientId, "MEDICATION_PUSH_TEST_REQUESTED", patientId);
    return { data: result };
  }
  if (resource === "notifications" && !id && method === "GET") return { data: await listNotifications(d, patientId) };
  if (resource === "notifications" && id === "read" && !action && method === "POST")
    return { data: await markNotificationsRead(d, patientId, await readOptional(request)) };
  if (resource === "notifications" && id === "clear" && !action && method === "POST") {
    const result = await clearNotifications(d, patientId, await readOptional(request));
    await audit(patientId, "MEDICATION_NOTIFICATIONS_CLEARED", patientId);
    return { data: result };
  }

  throw new AppError(404, "Endpoint not found");
}
