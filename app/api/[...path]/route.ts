import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import argon2 from "argon2";
import { z } from "zod";
import { Document } from "mongodb";
import { performance } from "node:perf_hooks";
import { ConfigurationError, db, connection, ensureSchemaForRuntime } from "@/lib/db";
import { handleMedAdhere } from "@/lib/medadhere-api";
import { privateFileCache, serveOriginalFile } from "@/lib/gridfs-file";
import {
  register,
  createSession,
  currentUser,
  publicUser,
  recover,
  clearSession,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import {
  AppError,
  checkOrigin,
  normalizePhone,
  rateLimit,
  digest,
  oid,
  authorize,
  listRecords,
  audit,
  passwordSchema,
} from "@/lib/security";
import {
  storeDocument,
  extractionSchema,
  retryDocument,
  workerStatus,
  reconcileOrphanDocuments,
} from "@/lib/processing";
import {
  reconcileReviewedMedicines,
} from "@/lib/prescription";
import { queryHistory } from "@/lib/rag";
import { conversationTurnSchema } from "@/lib/ai-conversation";
import {
  isGroqTranscriptionEnabled,
  isGroqTtsEnabled,
  isAzureTtsEnabled,
  MAX_TRANSCRIPTION_BYTES,
  MAX_TTS_CHARS,
  synthesizeGroqSpeech,
  synthesizeAzureSpeech,
  transcribeAudio,
} from "@/lib/voice";
import {
  createSharingCode,
  requestAccess,
  requestPharmacyAccess,
  decideAccess,
} from "@/lib/access";
import {
  bmdcStatus,
  decideBmdcVerification,
  listVerifiedDoctors,
  requireVerifiedDoctor,
  reviewDoctor,
} from "@/lib/doctor-verification";
import {
  actOnAppointment,
  appointmentView,
  bookAppointment,
  doctorAvailability,
  issueConsultationToken,
  listAppointments,
  receiveTelemedicineWebhook,
  recordSessionEvent,
  saveAvailability,
  slotsForDate,
  telemedicineDiagnostics,
} from "@/lib/telemedicine";
import {
  amendPrescription,
  appointmentPrescriptions,
  cancelPrescription,
  createPrescriptionDraft,
  deletePrescriptionDraft,
  getPrescription,
  issuePrescription,
  listPrescriptions,
  prescriptionView,
  updatePrescriptionDraft,
  withPrescriptions,
} from "@/lib/prescriptions";
import { normalizeCategory } from "@/lib/medical";
import {
  createHealthMeasurement,
  healthSummary,
  updateHealthMeasurement,
  type HealthMeasurement,
} from "@/lib/health-measurements";
import {
  createHealthMeasurementSchema,
  updateHealthMeasurementSchema,
} from "@/lib/health-validation";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const json = (data: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...extraHeaders },
  });
async function boundedFormData(req: Request, maxBytes: number) {
  if (!req.body) throw new AppError(400, "A recording is required.");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new AppError(413, "Recording is too large. Keep it under 10 MB.");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Response(body, { headers: req.headers }).formData();
}
function serverTiming(startedAt: number, timings: Record<string, number>) {
  return [
    ...Object.entries(timings).map(([name, duration]) => `${name};dur=${duration.toFixed(1)}`),
    `total;dur=${(performance.now() - startedAt).toFixed(1)}`,
  ].join(", ");
}
function aiEventStream(
  work: (
    emit: {
      onProgress: (stage: string) => void;
      onDelta: (text: string) => void;
      onSentence: (sentence: {
        text: string;
        language: "English" | "Bangla";
        index: number;
      }) => void;
    },
    signal: AbortSignal,
  ) => Promise<unknown>,
  requestSignal: AbortSignal,
) {
  const encoder = new TextEncoder();
  const cancellation = new AbortController();
  let closed = false;
  const abort = () => cancellation.abort(requestSignal.reason);
  requestSignal.addEventListener("abort", abort, { once: true });
  if (requestSignal.aborted) abort();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        requestSignal.removeEventListener("abort", abort);
        controller.close();
      };
      send({ type: "status", stage: "retrieving" });
      void work(
        {
          onProgress: (stage) => send({ type: "status", stage }),
          onDelta: (text) => send({ type: "delta", text }),
          onSentence: (sentence) => send({ type: "sentence", ...sentence }),
        },
        cancellation.signal,
      )
        .then((answer) => {
          send({ type: "answer", answer });
          close();
        })
        .catch((error: unknown) => {
          if (cancellation.signal.aborted) {
            close();
            return;
          }
          if (!(error instanceof AppError))
            console.error("[ai] stream-failed", error);
          send({
            type: "error",
            status: error instanceof AppError ? error.status : 503,
            message: error instanceof AppError
              ? error.message
              : "The assistant could not complete this request. Please try again.",
          });
          close();
        });
    },
    cancel() {
      closed = true;
      cancellation.abort();
      requestSignal.removeEventListener("abort", abort);
    },
  });
  return new Response(stream, {
    headers: {
      "Cache-Control": "no-cache, no-store, no-transform",
      "Content-Type": "text/event-stream; charset=utf-8",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
const pendingRecord = (record: Document) =>
  ["UPLOADED", "QUEUED", "PROCESSING"].includes(record.status);
const recordWorker = (pending: boolean) =>
  pending ? workerStatus().catch(() => ({ online: false, lastSeenAt: null })) : null;
async function readLimitedBody(request: Request, maxBytes: number) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new AppError(413, "Request body too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
async function handle(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const startedAt = performance.now();
  const timings: Record<string, number> = {};
  const { path } = await params;
  const route = path.join("/");
  const isMedAdhereRoute = path[0] === "medadhere";
  const timingHeaders = () =>
    isMedAdhereRoute ? { "Server-Timing": serverTiming(startedAt, timings) } : undefined;
  const originalFile = path.length === 3 && path[0] === "records" && path[2] === "file";
  const method = req.method;
  try {
    // LiveKit server webhook: no origin header, no user session — verify the
    // webhook signature against the raw body before anything else.
    if (route === "telemedicine/webhook" && method === "POST") {
      if (Number(req.headers.get("content-length") || 0) > 64 * 1024)
        throw new AppError(413, "Request body too large");
      const raw = await readLimitedBody(req, 64 * 1024);
      let event;
      try {
        event = await receiveTelemedicineWebhook(
          raw,
          req.headers.get("authorization"),
        );
      } catch {
        return json({ error: "Invalid webhook signature" }, 401);
      }
      await recordSessionEvent(await db(), event);
      return json({ ok: true });
    }
    checkOrigin(req);
    const dbStartedAt = performance.now();
    const d = await db();
    timings.db = performance.now() - dbStartedAt;
    const read = () => {
      if (Number(req.headers.get("content-length") || 0) > 1000000)
        throw new AppError(413, "Request body too large");
      return req.json();
    };
    if (
      method === "POST" &&
      ["auth/register", "auth/login", "auth/recover"].includes(route)
    ) {
      await rateLimit("auth-global", 80);
      const body = await read();
      if (typeof body.phone !== "string")
        throw new AppError(400, "Mobile number required");
      await rateLimit(`auth:${normalizePhone(body.phone)}`, 8);
      if (route === "auth/register") {
        const result = await register(body);
        const keepSignedIn =
          z.boolean().optional().parse(body.keepSignedIn) ?? true;
        await createSession(result.id, keepSignedIn);
        return json(result, 201);
      }
      if (route === "auth/recover") {
        await recover(
          body.phone,
          z.string().min(20).max(100).parse(body.code),
          body.password,
        );
        await clearSession();
        return json({ ok: true });
      }
      const user = await d
        .collection("users")
        .findOne({ phoneE164: normalizePhone(body.phone), status: "ACTIVE" });
      const password = z.string().max(128).parse(body.password);
      if (!user || !(await argon2.verify(user.passwordHash, password)))
        throw new AppError(401, "Invalid mobile number or password");
      const keepSignedIn =
        z.boolean().optional().parse(body.keepSignedIn) ?? true;
      await createSession(String(user._id), keepSignedIn);
      return json({ user: publicUser(user) });
    }
    if (route === "auth/logout" && method === "POST") {
      const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
      if (token)
        await d.collection("sessions").deleteOne({ tokenHash: digest(token) });
      await clearSession();
      return json({ ok: true });
    }
    const authStartedAt = performance.now();
    const user = await currentUser().finally(() => {
      timings.auth = performance.now() - authStartedAt;
    });
    const uid = String(user._id);
    const rateLimitStartedAt = performance.now();
    try {
      await rateLimit(`api:${uid}`, 200, 1);
    } finally {
      timings.rate_limit = performance.now() - rateLimitStartedAt;
    }
    if (path[0] === "medadhere") {
      const schemaStartedAt = performance.now();
      try {
        await ensureSchemaForRuntime();
      } finally {
        timings.schema = performance.now() - schemaStartedAt;
      }
      const serviceStartedAt = performance.now();
      let result: Awaited<ReturnType<typeof handleMedAdhere>>;
      try {
        result = await handleMedAdhere(d, user, {
          method,
          path,
          searchParams: req.nextUrl.searchParams,
          headers: req.headers,
          read,
        });
      } finally {
        timings.medication_service = performance.now() - serviceStartedAt;
      }
      return json(result.data, result.status ?? 200, timingHeaders());
    }
    if (path[0] === "health") {
      if (user.role !== "PATIENT")
        throw new AppError(403, "Patient account required");
      await ensureSchemaForRuntime();
      if (route === "health/summary" && method === "GET")
        return json(await healthSummary(d, uid));
      if (route === "health/logs" && method === "POST") {
        await rateLimit(`health-log:${uid}`, 30, 1);
        const input = createHealthMeasurementSchema.parse(await read());
        const result = await createHealthMeasurement(
          d.collection<HealthMeasurement>("health_measurements"),
          uid,
          input,
        );
        await audit(uid, result.duplicate ? "HEALTH_MEASUREMENT_RETRY" : "HEALTH_MEASUREMENT_CREATED", uid);
        return json(
          {
            id: String(result.measurement._id),
            version: result.measurement.version,
            duplicate: result.duplicate,
          },
          result.duplicate ? 200 : 201,
        );
      }
      if (path.length === 3 && path[1] === "logs" && method === "PUT") {
        await rateLimit(`health-log:${uid}`, 30, 1);
        const id = oid(path[2]);
        const input = updateHealthMeasurementSchema.parse(await read());
        const updated = await updateHealthMeasurement(
          d.collection<HealthMeasurement>("health_measurements"),
          uid,
          id,
          input,
        );
        await audit(uid, "HEALTH_MEASUREMENT_CORRECTED", String(id));
        return json({ id: String(updated?._id), version: updated?.version });
      }
      throw new AppError(404, "Health endpoint not found");
    }
    if (route === "auth/me")
      return json({
        user: publicUser(user),
        profile: req.nextUrl.searchParams.get("profile") === "0" ? null : await d
          .collection(
            user.role === "DOCTOR"
              ? "doctor_profiles"
              : user.role === "PHARMACY"
                ? "pharmacy_profiles"
                : "patient_profiles",
          )
          .findOne({ userId: uid }),
      });
    if (route === "auth/password" && method === "POST") {
      const body = await read();
      passwordSchema.parse(body.password);
      if (
        !(await argon2.verify(
          user.passwordHash,
          z.string().max(128).parse(body.currentPassword),
        ))
      )
        throw new AppError(400, "Current password is incorrect");
      await d
        .collection("users")
        .updateOne(
          { _id: user._id },
          {
            $set: {
              passwordHash: await argon2.hash(body.password, {
                type: argon2.argon2id,
              }),
            },
          },
        );
      await d.collection("sessions").deleteMany({ userId: uid });
      await clearSession();
      await audit(uid, "PASSWORD_CHANGED", uid);
      return json({ ok: true });
    }
    if (route === "profile" && method === "PATCH") {
      const body = z
        .object({
          name: z.string().min(2).max(100),
          dateOfBirth: z.string().max(10).optional(),
          gender: z.string().max(40).optional(),
          pharmacyName: z.string().trim().min(2).max(150).optional(),
          registrationNumber: z.string().trim().min(1).max(100).optional(),
          address: z.string().trim().min(2).max(300).optional(),
          credentialDetails: z.string().trim().min(2).max(2000).optional(),
        })
        .parse(await read());
      if (user.role === "PHARMACY") {
        const { pharmacyName, registrationNumber, address, credentialDetails } =
          body;
        if (
          !pharmacyName ||
          !registrationNumber ||
          !address ||
          !credentialDetails
        )
          throw new AppError(400, "Complete all pharmacy registration details");
        const session = connection().startSession();
        try {
          await session.withTransaction(async () => {
            const profileResult = await d
              .collection("pharmacy_profiles")
              .updateOne(
                { userId: uid },
                {
                  $set: {
                    pharmacyName,
                    registrationNumber,
                    address,
                    workplace: address,
                    credentialDetails,
                    updatedAt: new Date(),
                  },
                },
                { session },
              );
            if (!profileResult.matchedCount)
              throw new AppError(404, "Pharmacy profile not found");
            await d.collection("users").updateOne(
              { _id: user._id },
              {
                $set: {
                  name: body.name,
                  professionalStatus: "PENDING",
                  updatedAt: new Date(),
                },
              },
              { session },
            );
            await d.collection("pharmacy_access_grants").updateMany(
              { pharmacyUserId: uid, revokedAt: null },
              {
                $set: {
                  revokedAt: new Date(),
                  revocationReason: "PHARMACY_PROFILE_CHANGED",
                },
              },
              { session },
            );
          });
        } finally {
          await session.endSession();
        }
        await audit(uid, "PHARMACY_PROFILE_UPDATED", uid);
      } else {
        await d
          .collection("users")
          .updateOne(
            { _id: user._id },
            { $set: { name: body.name, updatedAt: new Date() } },
          );
      }
      if (user.role === "PATIENT")
        await d
          .collection("patient_profiles")
          .updateOne(
            { userId: uid },
            { $set: { dateOfBirth: body.dateOfBirth, gender: body.gender } },
            { upsert: true },
          );
      return json({ ok: true });
    }
    if (route === "doctors" && method === "GET")
      return json({ doctors: await listVerifiedDoctors(d) });
    if (
      path[0] === "doctors" &&
      path.length === 3 &&
      path[2] === "slots" &&
      method === "GET"
    )
      return json(
        await slotsForDate(
          d,
          path[1],
          req.nextUrl.searchParams.get("date") || "",
        ),
      );
    if (route === "appointments") {
      if (method === "GET") {
        const diagnostics = await telemedicineDiagnostics();
        return json({
          appointments: await withPrescriptions(
            d,
            await listAppointments(d, user, new Date(), diagnostics.enabled),
          ),
          telemedicine: diagnostics.enabled,
          telemedicineDiagnostics: diagnostics,
        });
      }
      if (method === "POST") {
        if (user.role !== "PATIENT")
          throw new AppError(403, "Patient account required");
        await rateLimit(`book:${uid}`, 10);
        const { appointment, created } = await bookAppointment(
          d,
          user,
          await read(),
        );
        return json(
          { appointment: appointmentView(appointment) },
          created ? 201 : 200,
        );
      }
    }
    if (route.startsWith("appointments/")) {
      const [, appointmentId, action] = route.split("/");
      if (method === "POST" && action === "prescription-draft" && path.length === 3)
        return json(
          {
            prescription: appointmentId
              ? await createPrescriptionDraft(
                  d,
                  user,
                  appointmentId,
                  await read(),
                )
              : null,
          },
          201,
        );
      if (method === "GET" && action === "prescriptions" && path.length === 3)
        return json({
          prescriptions: await appointmentPrescriptions(d, user, appointmentId),
        });
      if (
        method === "POST" &&
        path.length === 3 &&
        ["confirm", "reject", "reschedule", "cancel", "complete"].includes(
          action,
        )
      )
        return json({
          appointment: appointmentView(
            (await actOnAppointment(
              d,
              user,
              appointmentId,
              action as "confirm",
              await read().catch(() => ({})),
            ))!,
          ),
        });
    }
    if (route === "prescriptions" && method === "GET")
      return json({ prescriptions: await listPrescriptions(d, user) });
    if (route.startsWith("prescriptions/")) {
      const [, prescriptionId, action] = route.split("/");
      if (path.length === 2) {
        if (method === "GET")
          return json({
            prescription: await getPrescription(d, user, prescriptionId),
          });
        if (method === "PUT")
          return json({
            prescription: prescriptionView(
              await updatePrescriptionDraft(
                d,
                user,
                prescriptionId,
                await read(),
              ),
            ),
          });
        if (method === "DELETE") {
          await deletePrescriptionDraft(d, user, prescriptionId);
          return json({ ok: true });
        }
      }
      if (method === "POST" && path.length === 3) {
        if (action === "issue")
          return json({
            prescription: prescriptionView(
              await issuePrescription(d, user, prescriptionId, await read()),
            ),
          });
        if (action === "amend")
          return json(
            {
              prescription: prescriptionView(
                await amendPrescription(d, user, prescriptionId, await read()),
              ),
            },
            201,
          );
        if (action === "cancel")
          return json({
            prescription: prescriptionView(
              await cancelPrescription(d, user, prescriptionId, await read()),
            ),
          });
      }
    }
    if (route === "doctor/availability") {
      if (user.role !== "DOCTOR")
        throw new AppError(403, "Doctor account required");
      if (method === "GET")
        return json({ availability: await doctorAvailability(d, uid) });
      if (method === "PUT")
        return json({
          availability: await saveAvailability(d, uid, await read()),
        });
    }
    if (route === "telemedicine/token" && method === "POST") {
      await rateLimit(`rtc:${uid}`, 30);
      const body = z
        .object({ appointmentId: z.string() })
        .parse(await read());
      return json(await issueConsultationToken(d, user, body.appointmentId));
    }
    if (route.startsWith("admin/")) {
      if (user.role !== "ADMIN")
        throw new AppError(403, "Administrator required");
      const sub = route.slice(6);
      if (sub === "overview") {
        const usersCollection = d.collection("users");
        const [users, patients, doctors, pharmacies, pending, storage, failedJobs] = await Promise.all([
          usersCollection.countDocuments(),
          usersCollection.countDocuments({ role: "PATIENT" }),
          usersCollection.countDocuments({ role: "DOCTOR" }),
          usersCollection.countDocuments({ role: "PHARMACY" }),
          usersCollection.countDocuments({
            role: { $in: ["DOCTOR", "PHARMACY"] },
            professionalStatus: "PENDING",
          }),
          d.collection("storage_usage").findOne({ key: "global" }),
          d.collection("processing_jobs").countDocuments({ status: "FAILED" }),
        ]);
        return json({
          users, patients, doctors, pharmacies, pending, storage, failedJobs,
        });
      }
      if (sub === "users" && method === "GET")
        return json({
          users: (await d.collection("users").find().limit(200).toArray()).map(
            publicUser,
          ),
        });
      if (sub === "doctors" && method === "GET") {
        const doctors = await d
          .collection("users")
          .find({ role: "DOCTOR" })
          .toArray();
        return json({
          doctors: await Promise.all(
            doctors.map(async (u) => {
              const id = String(u._id);
              const profile = await d
                .collection("doctor_profiles")
                .findOne({ userId: id });
              return {
                ...publicUser(u),
                profile,
                bmdcStatus: bmdcStatus(profile),
                events: await d
                  .collection("doctor_verification_events")
                  .find({ doctorId: id })
                  .sort({ createdAt: -1 })
                  .limit(10)
                  .toArray(),
              };
            }),
          ),
        });
      }
      if (sub === "pharmacies" && method === "GET") {
        const pharmacies = await d
          .collection("users")
          .find({ role: "PHARMACY" })
          .toArray();
        return json({
          pharmacies: await Promise.all(
            pharmacies.map(async (u) => ({
              ...publicUser(u),
              profile: await d
                .collection("pharmacy_profiles")
                .findOne({ userId: String(u._id) }),
            })),
          ),
        });
      }
      if (sub === "review" && method === "POST") {
        const body = z
          .object({
            id: z.string(),
            decision: z.enum(["APPROVED", "REJECTED"]),
          })
          .parse(await read());
        await reviewDoctor(d, uid, body);
        return json({ ok: true });
      }
      if (sub === "doctor-verification" && method === "POST") {
        await decideBmdcVerification(d, uid, await read());
        return json({ ok: true });
      }
      if (sub === "pharmacy-review" && method === "POST") {
        const body = z
          .object({
            id: z.string(),
            decision: z.enum(["APPROVED", "REJECTED"]),
          })
          .parse(await read());
        const session = connection().startSession();
        try {
          await session.withTransaction(async () => {
            const result = await d.collection("users").updateOne(
              { _id: oid(body.id), role: "PHARMACY" },
              {
                $set: {
                  professionalStatus: body.decision,
                  reviewedAt: new Date(),
                  reviewedBy: uid,
                },
              },
              { session },
            );
            if (!result.matchedCount)
              throw new AppError(404, "Pharmacy not found");
            if (body.decision === "REJECTED")
              await d.collection("pharmacy_access_grants").updateMany(
                { pharmacyUserId: body.id, revokedAt: null },
                {
                  $set: {
                    revokedAt: new Date(),
                    revocationReason: "PHARMACY_VERIFICATION_REJECTED",
                  },
                },
                { session },
              );
          });
        } finally {
          await session.endSession();
        }
        await audit(uid, "PHARMACY_" + body.decision, body.id);
        return json({ ok: true });
      }
      if (sub === "status" && method === "POST") {
        const body = z
          .object({ id: z.string(), status: z.enum(["ACTIVE", "SUSPENDED"]) })
          .parse(await read());
        if (body.id === uid)
          throw new AppError(400, "Cannot suspend your own account");
        await d
          .collection("users")
          .updateOne(
            { _id: oid(body.id), role: { $ne: "ADMIN" } },
            { $set: { status: body.status } },
          );
        await d.collection("sessions").deleteMany({ userId: body.id });
        await audit(uid, "ACCOUNT_" + body.status, body.id);
        return json({ ok: true });
      }
      if (sub === "audit")
        return json({
          events: await d
            .collection("audit_events")
            .find()
            .sort({ createdAt: -1 })
            .limit(100)
            .toArray(),
        });
      if (sub === "system")
        return json({
          database:
            (await d.command({ ping: 1 })).ok === 1
              ? "Connected"
              : "Unavailable",
          storage: await d
            .collection("storage_usage")
            .findOne({ key: "global" }),
          jobs: await d
            .collection("processing_jobs")
            .find({}, { projection: { documentId: 0, patientId: 0 } })
            .sort({ createdAt: -1 })
            .limit(50)
            .toArray(),
        });
      if (sub === "organizations") {
        if (method === "POST") {
          const body = z
            .object({
              name: z.string().min(2).max(150),
              address: z.string().max(300),
            })
            .parse(await read());
          await d
            .collection("organizations")
            .insertOne({ ...body, createdAt: new Date() });
        }
        return json({
          organizations: await d.collection("organizations").find().toArray(),
        });
      }
    }
    if (route === "access" && method === "GET") {
      if (!["PATIENT", "DOCTOR", "PHARMACY"].includes(user.role))
        throw new AppError(403, "Provider or patient account required");
      const patient = user.role === "PATIENT";
      const pharmacy = user.role === "PHARMACY";
      const readAccess = async (kind: "requests" | "grants") => {
        if (patient) {
          const [doctorRows, pharmacyRows] = await Promise.all([
            d.collection(`doctor_access_${kind}`).find({ patientId: uid }).toArray(),
            d.collection(`pharmacy_access_${kind}`).find({ patientId: uid }).toArray(),
          ]);
          return [
            ...doctorRows.map((row) => ({ ...row, providerRole: "DOCTOR" })),
            ...pharmacyRows,
          ];
        }
        return d
          .collection(`${pharmacy ? "pharmacy" : "doctor"}_access_${kind}`)
          .find(pharmacy ? { pharmacyUserId: uid } : { doctorId: uid })
          .toArray();
      };
      const [requests, grants] = await Promise.all([
        readAccess("requests"),
        readAccess("grants"),
      ]);
      return json({
        requests: requests.sort(
          (a, b) =>
            new Date((b as Document).createdAt).getTime() -
            new Date((a as Document).createdAt).getTime(),
        ),
        grants: grants.sort(
          (a, b) =>
            new Date((b as Document).createdAt).getTime() -
            new Date((a as Document).createdAt).getTime(),
        ),
      });
    }
    if (route === "access/code" && method === "POST") {
      await rateLimit(`share:${uid}`, 10);
      return json(await createSharingCode(user));
    }
    if (route === "access/request" && method === "POST") {
      await rateLimit(`request:${uid}`, 10);
      const code = z.string().min(10).max(100).parse((await read()).code);
      if (user.role === "DOCTOR") await requestAccess(user, code);
      else if (user.role === "PHARMACY")
        await requestPharmacyAccess(user, code);
      else throw new AppError(403, "Provider account required");
      return json({ ok: true });
    }
    if (route === "access/decision" && method === "POST") {
      await decideAccess(user, await read());
      return json({ ok: true });
    }
    if (route === "access/revoke" && method === "POST") {
      if (user.role !== "PATIENT") throw new AppError(403, "Patient required");
      const id = z.string().parse((await read()).id);
      let result = await d
        .collection("doctor_access_grants")
        .updateOne(
          { _id: oid(id), patientId: uid },
          { $set: { revokedAt: new Date() } },
        );
      if (!result.matchedCount) {
        result = await d.collection("pharmacy_access_grants").updateOne(
          { _id: oid(id), patientId: uid },
          { $set: { revokedAt: new Date() } },
        );
      }
      if (!result.matchedCount) throw new AppError(404, "Grant not found");
      await audit(uid, "ACCESS_REVOKED", id);
      return json({ ok: true });
    }
    const patientId = req.nextUrl.searchParams.get("patientId") || uid;
    if (route === "records" && method === "GET") {
      const records = await listRecords(user, patientId);
      const [, worker] = await Promise.all([
        audit(uid, "RECORDS_VIEWED", patientId),
        recordWorker(records.some(pendingRecord)),
      ]);
      return json({
        records: records.map((record) => ({
          ...record,
          category: normalizeCategory(record.category),
        })),
        worker,
      });
    }
    if (route === "records/upload" && method === "POST") {
      await rateLimit(`upload:${uid}`, 15);
      const uploadCapability =
        user.role === "PHARMACY"
          ? "UPLOAD_PHARMACY_DOCUMENT"
          : "ADD_CLINICAL_DOCUMENT";
      await authorize(user, patientId, uploadCapability);
      if (
        Number(req.headers.get("content-length") || 0) >
        Number(process.env.MAX_FILE_MB || 5) * 1024 * 1024 + 65536
      )
        throw new AppError(413, "Upload too large");
      const form = await req.formData(),
        file = form.get("file");
      if (!(file instanceof File)) throw new AppError(400, "Select a file");
      const bytes = Buffer.from(await file.arrayBuffer());
      await authorize(user, patientId, uploadCapability);
      const pharmacyProfile =
        user.role === "PHARMACY"
          ? await d
              .collection("pharmacy_profiles")
              .findOne({ userId: uid })
          : null;
      return json(
        {
          id: await storeDocument(
            bytes,
            file.name,
            patientId,
            uid,
            pharmacyProfile
              ? {
                  source: "PHARMACY_UPLOAD",
                  organizationId: String(pharmacyProfile._id),
                  organizationName: pharmacyProfile.pharmacyName,
                  staffName: user.name,
                }
              : undefined,
          ),
        },
        201,
      );
    }
    if (route === "records/reconcile" && method === "POST") {
      if (user.role === "PHARMACY")
        throw new AppError(403, "This operation is not available to pharmacies");
      await rateLimit(`reconcile:${uid}`, 5);
      await authorize(user, patientId, "READ_RECORDS");
      const requeued = await reconcileOrphanDocuments();
      await audit(uid, "DOCUMENTS_REQUEUED", String(requeued));
      return json({ ok: true, requeued });
    }
    if (route.startsWith("records/")) {
      const [, id, action] = route.split("/"),
        doc = await d.collection("medical_documents").findOne({ _id: oid(id) });
      if (!doc) throw new AppError(404, "Record not found");
      await authorize(user, doc.patientId, "READ_RECORDS", doc);
      if (originalFile && method === "GET")
        return await serveOriginalFile(req, doc, uid, id);
      if (!action && method === "GET") {
        const requestedPatient = req.nextUrl.searchParams.get("patientId");
        if (requestedPatient && doc.patientId !== requestedPatient)
          throw new AppError(404, "Record not found");
        const [, worker] = await Promise.all([
          audit(uid, "DOCUMENT_VIEWED", id),
          recordWorker(pendingRecord(doc)),
        ]);
        return json({
          record: {
            ...doc,
            category: normalizeCategory(doc.category),
            pageTexts: doc.pageTexts ?? [],
          },
          worker,
        });
      }
      if (user.role !== "PATIENT" || doc.patientId !== uid)
        throw new AppError(
          403,
          "Only the patient can review or retry a report",
        );
      if (action === "review" && method === "POST") {
        if (doc.documentSource === "TELEMEDICINE_PRESCRIPTION")
          throw new AppError(
            403,
            "A doctor-issued prescription cannot be edited.",
          );
        if (
          !((doc.extracted || doc.confirmed) && ["NEEDS_REVIEW", "COMPLETED"].includes(doc.status)) &&
          !(doc.status === "FAILED" && doc.fileId)
        )
          throw new AppError(
            409,
            "Wait for extraction before reviewing this report",
          );
        const submitted = extractionSchema.parse(await read());
        if (submitted.observations.some((o) => o.page > (doc.pageCount || 1)))
          throw new AppError(400, "Invalid source page");
        const prescription = reconcileReviewedMedicines(
          submitted.prescription,
          doc.extracted?.prescription,
          doc.pageCount || 1,
        );
        const confirmed = { ...submitted, prescription };
        if (!prescription) delete confirmed.prescription;
        const session = connection().startSession();
        const reviewedAt = new Date();
        const verification = "PATIENT_CONFIRMED";
        try {
          await session.withTransaction(async () => {
            const result = await d.collection("medical_documents").updateOne(
              { _id: doc._id, status: doc.status, reviewedAt: doc.reviewedAt ?? null },
              {
                $set: {
                  confirmed, title: confirmed.title, category: confirmed.category,
                  reportDate: confirmed.reportDate, status: "COMPLETED", verification,
                  extractionState: "EXTRACTED", reviewedAt, reviewedBy: uid, error: null,
                  patientCorrected: !doc.extracted || digest(JSON.stringify(doc.extracted)) !== digest(JSON.stringify(confirmed)),
                },
              },
              { session },
            );
            if (!result.matchedCount) throw new AppError(409, "This report changed. Refresh it and review again.");
            const filter = { documentId: id, patientId: doc.patientId };
            await d.collection("medical_observations").deleteMany(filter, { session });
            if (confirmed.category !== "NON_MEDICAL" && confirmed.observations.length)
              await d.collection("medical_observations").insertMany(
                confirmed.observations.map((observation) => ({
                  ...observation, ...filter, filename: doc.filename, reportDate: confirmed.reportDate,
                  category: confirmed.category, verification, processingVersion: doc.processingVersion ?? null,
                  contentHash: doc.contentHash ?? null, createdAt: reviewedAt,
                })),
                { session },
              );
            await d.collection("audit_events").insertOne(
              { actorId: uid, action: "EXTRACTION_REVIEWED", targetId: id, createdAt: reviewedAt },
              { session },
            );
          });
        } finally {
          await session.endSession();
        }
        return json({ ok: true });
      }
      if (action === "retry" && method === "POST") {
        await rateLimit(`retry:${uid}`, 10);
        await retryDocument(id, doc.patientId);
        return json({ ok: true });
      }
    }
    if (route === "ai/voice-status" && method === "GET") {
      await authorize(user, patientId, "QUERY_MEDICAL_HISTORY");
      return json({
        available: isGroqTranscriptionEnabled(),
        ttsAvailable: isGroqTtsEnabled(),
        sttProvider: isGroqTranscriptionEnabled() ? "groq-whisper" : null,
        sttEnabled: process.env.GROQ_STT_ENABLED === "true",
        groqApiKeyConfigured: !!process.env.GROQ_API_KEY,
        ttsProvider: isAzureTtsEnabled()
          ? "azure-speech"
          : isGroqTtsEnabled()
            ? "groq-tts"
            : null,
        streamingChat: true,
      });
    }
    if (route === "ai/transcribe" && method === "POST") {
      await rateLimit(`ai-transcription:${uid}`, 60);
      await authorize(user, patientId, "QUERY_MEDICAL_HISTORY");
      const maxRequestBytes = MAX_TRANSCRIPTION_BYTES + 65536;
      const contentLength = req.headers.get("content-length");
      if (
        contentLength &&
        /^\d+$/u.test(contentLength) &&
        Number(contentLength) > maxRequestBytes
      )
        throw new AppError(413, "Recording is too large. Keep it under 10 MB.");
      const form = await boundedFormData(req, maxRequestBytes);
      const audio = form.get("audio");
      if (!(audio instanceof File)) throw new AppError(400, "Record a question before transcribing.");
      if (form.get("consent") !== "true")
        throw new AppError(400, "Confirm that you agree to send this recording for transcription.");
      if (audio.size > MAX_TRANSCRIPTION_BYTES)
        throw new AppError(413, "Recording is too large. Keep it under 10 MB.");
      const languageField = form.get("language");
      const preferredLanguage = z
        .enum(["Auto", "English", "Bangla"])
        .catch("Auto")
        .parse(typeof languageField === "string" ? languageField : "Auto");
      return json({
        text: await transcribeAudio(await audio.arrayBuffer(), audio.type, req.signal, {
          language: preferredLanguage,
        }),
      });
    }
    if (route === "ai/speak" && method === "POST") {
      await rateLimit(`ai-tts:${uid}`, 60);
      await authorize(user, patientId, "QUERY_MEDICAL_HISTORY");
      const body = z
        .object({
          text: z.string().trim().min(1).max(MAX_TTS_CHARS),
          consent: z.literal(true),
          language: z.enum(["English", "Bangla"]).default("English"),
          voice: z.string().max(40).optional(),
        })
        .parse(await read());
      const audioBuffer =
        process.env.AZURE_SPEECH_ENABLED === "true"
          ? await synthesizeAzureSpeech(body.text, body.language, req.signal)
          : body.language === "English"
            ? await synthesizeGroqSpeech(body.text, req.signal, body.voice)
            : (() => {
                throw new AppError(
                  503,
                  "No Bengali neural voice is configured. Configure AZURE_SPEECH or use a device-local voice.",
                );
              })();
      return new NextResponse(audioBuffer, {
        status: 200,
        headers: {
          "Content-Type": "audio/wav",
          "Cache-Control": "no-store",
        },
      });
    }
    if ((route === "ai" || route === "ai/stream") && method === "POST") {
      await rateLimit(`ai:${uid}`, 60);
      const body = z
        .object({
          question: z.string().max(1000),
          language: z.enum(["Auto", "English", "Bangla"]).default("Auto"),
          history: z.array(conversationTurnSchema).max(10).default([]),
          mode: z.enum(["standard", "voice"]).default("standard"),
          sessionStart: z.boolean().default(false),
        })
        .refine(
          (val) => val.sessionStart || val.question.trim().length >= 1,
          { message: "Enter a message or question." },
        )
        .parse(await read());
      await authorize(user, patientId, "QUERY_MEDICAL_HISTORY");
      if (route === "ai/stream")
        return aiEventStream(
          (emit, signal) =>
            queryHistory(user, patientId, body.question, body.language, {
              history: body.history,
              mode: body.mode,
              sessionStart: body.sessionStart,
              onProgress: emit.onProgress,
              onDelta: emit.onDelta,
              onSentence: emit.onSentence,
              signal,
            }),
          req.signal,
        );
      return json(
        await queryHistory(user, patientId, body.question, body.language, {
          history: body.history,
          mode: body.mode,
          sessionStart: body.sessionStart,
          signal: req.signal,
        }),
      );
    }
    if (route === "pharmacy/encounters" && method === "POST") {
      await authorize(user, patientId, "CREATE_PHARMACY_ENCOUNTER");
      const body = z
        .object({
          visitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          patientReportedConcern: z.string().trim().min(2).max(2000),
          relevantHistoryReviewed: z.string().max(5000),
          guidanceOrService: z.string().trim().min(2).max(5000),
          doctorReferralRecommended: z.enum(["YES", "NO"]),
          notes: z.string().max(5000),
        })
        .parse(await read());
      const pharmacy = await d
        .collection("pharmacy_profiles")
        .findOne({ userId: uid });
      if (!pharmacy) throw new AppError(403, "Pharmacy profile is unavailable");
      const pharmacyEncounter = {
        ...body,
        pharmacyId: String(pharmacy._id),
        pharmacyName: pharmacy.pharmacyName,
        pharmacyRegistrationNumber: pharmacy.registrationNumber,
        staffId: uid,
        staffName: user.name,
      };
      const text = [
        "Pharmacy assistance encounter. This is not a diagnosis or prescription.",
        `Visit date: ${body.visitDate}`,
        `Patient-reported concern: ${body.patientReportedConcern}`,
        `Relevant history reviewed: ${body.relevantHistoryReviewed || "Not recorded"}`,
        `Guidance or service provided: ${body.guidanceOrService}`,
        `Doctor referral recommended: ${body.doctorReferralRecommended}`,
        `Notes: ${body.notes || "Not recorded"}`,
        `Pharmacy: ${pharmacy.pharmacyName}`,
      ].join("\n");
      const session = connection().startSession();
      let documentId = "";
      try {
        await session.withTransaction(async () => {
          const result = await d.collection("medical_documents").insertOne(
            {
              patientId,
              authorId: uid,
              authorName: user.name,
              documentSource: "PHARMACY_ENCOUNTER",
              organizationId: String(pharmacy._id),
              organizationName: pharmacy.pharmacyName,
              uploadedByStaffId: uid,
              uploadedByStaffName: user.name,
              title: "Pharmacy assistance encounter",
              filename: "Pharmacy encounter",
              category: "PHARMACY_ENCOUNTER",
              reportDate: body.visitDate,
              status: "COMPLETED",
              verification: "UNREVIEWED",
              pharmacyEncounter,
              createdAt: new Date(),
            },
            { session },
          );
          documentId = String(result.insertedId);
          await d.collection("medical_encounters").insertOne(
            {
              ...pharmacyEncounter,
              patientId,
              documentId,
              encounterType: "PHARMACY_ASSISTANCE",
              createdAt: new Date(),
            },
            { session },
          );
          await d.collection("document_chunks").insertOne(
            {
              patientId,
              documentId,
              page: 1,
              text,
              category: "PHARMACY_ENCOUNTER",
              reportDate: body.visitDate,
              verification: "UNREVIEWED",
              createdAt: new Date(),
            },
            { session },
          );
        });
      } finally {
        await session.endSession();
      }
      await audit(uid, "PHARMACY_ENCOUNTER_CREATED", documentId);
      return json({ ok: true, id: documentId }, 201);
    }
    if (route === "pharmacy/dispensing" && method === "POST") {
      await authorize(user, patientId, "RECORD_MEDICINE_DISPENSING");
      const body = z
        .object({
          medicineName: z.string().trim().min(1).max(160),
          activeIngredient: z.string().trim().max(160).optional(),
          activeIngredientVerified: z.boolean().default(false),
          strength: z.string().trim().max(100),
          quantitySupplied: z.string().trim().min(1).max(100),
          dispensingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          prescriptionReference: z.string().trim().max(200).optional(),
        })
        .refine(
          (value) =>
            !value.activeIngredientVerified || !!value.activeIngredient,
          { message: "Enter the verified active ingredient" },
        )
        .parse(await read());
      const pharmacy = await d
        .collection("pharmacy_profiles")
        .findOne({ userId: uid });
      if (!pharmacy) throw new AppError(403, "Pharmacy profile is unavailable");
      const dispensing = {
        medicineName: body.medicineName,
        activeIngredient: body.activeIngredientVerified
          ? body.activeIngredient
          : null,
        activeIngredientVerified: body.activeIngredientVerified,
        strength: body.strength || null,
        quantitySupplied: body.quantitySupplied,
        dispensingDate: body.dispensingDate,
        prescriptionReference: body.prescriptionReference || null,
        pharmacyId: String(pharmacy._id),
        pharmacyName: pharmacy.pharmacyName,
        pharmacyRegistrationNumber: pharmacy.registrationNumber,
        staffId: uid,
        staffName: user.name,
      };
      const text = [
        "Medicine dispensed by a pharmacy. Dispensing does not establish that the patient consumed the medicine.",
        `Medicine: ${dispensing.medicineName}`,
        ...(dispensing.activeIngredient
          ? [`Verified active ingredient: ${dispensing.activeIngredient}`]
          : []),
        `Strength: ${dispensing.strength || "Not recorded"}`,
        `Quantity supplied: ${dispensing.quantitySupplied}`,
        `Dispensing date: ${dispensing.dispensingDate}`,
        `Prescription reference: ${dispensing.prescriptionReference || "Not recorded"}`,
        `Pharmacy: ${pharmacy.pharmacyName}`,
      ].join("\n");
      const session = connection().startSession();
      let documentId = "";
      try {
        await session.withTransaction(async () => {
          const result = await d.collection("medical_documents").insertOne(
            {
              patientId,
              authorId: uid,
              authorName: user.name,
              documentSource: "PHARMACY_DISPENSING",
              organizationId: String(pharmacy._id),
              organizationName: pharmacy.pharmacyName,
              uploadedByStaffId: uid,
              uploadedByStaffName: user.name,
              title: `Medicine dispensed: ${body.medicineName}`,
              filename: "Medicine dispensing record",
              category: "MEDICINE_DISPENSING",
              reportDate: body.dispensingDate,
              status: "COMPLETED",
              verification: "UNREVIEWED",
              pharmacyDispensing: dispensing,
              createdAt: new Date(),
            },
            { session },
          );
          documentId = String(result.insertedId);
          await d.collection("document_chunks").insertOne(
            {
              patientId,
              documentId,
              page: 1,
              text,
              category: "MEDICINE_DISPENSING",
              reportDate: body.dispensingDate,
              verification: "UNREVIEWED",
              createdAt: new Date(),
            },
            { session },
          );
        });
      } finally {
        await session.endSession();
      }
      await audit(uid, "MEDICINE_DISPENSED", documentId);
      return json({ ok: true, id: documentId }, 201);
    }
    if (route === "encounters" && method === "POST") {
      await authorize(user, patientId, "CREATE_OUTPATIENT_ENCOUNTER");
      if (user.role !== "DOCTOR")
        throw new AppError(403, "Doctor account required");
      await requireVerifiedDoctor(d, uid);
      const body = z
        .object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          organization: z.string().max(200),
          chiefComplaint: z.string().min(2).max(2000),
          notes: z.string().min(2).max(10000),
          history: z.string().max(5000),
          diagnosis: z.string().max(2000),
          testOrders: z.string().max(2000),
          followUp: z.string().max(2000),
        })
        .parse(await read());
      const text = Object.entries(body)
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n");
      const session = connection().startSession();
      try {
        await session.withTransaction(async () => {
          const result = await d
            .collection("medical_documents")
            .insertOne(
              {
                patientId,
                authorId: uid,
                authorName: user.name,
                title: body.chiefComplaint,
                filename: "Clinical encounter",
                category: "CLINICAL_NOTE",
                reportDate: body.date,
                status: "COMPLETED",
                verification: "CLINICIAN_AUTHORED",
                encounter: body,
                createdAt: new Date(),
              },
              { session },
            );
          await d
            .collection("medical_encounters")
            .insertOne(
              {
                ...body,
                patientId,
                doctorId: uid,
                documentId: String(result.insertedId),
                createdAt: new Date(),
              },
              { session },
            );
          await d
            .collection("document_chunks")
            .insertOne(
              {
                patientId,
                documentId: String(result.insertedId),
                page: 1,
                text,
              },
              { session },
            );
        });
      } finally {
        await session.endSession();
      }
      await audit(uid, "ENCOUNTER_CREATED", patientId);
      return json({ ok: true }, 201);
    }
    throw new AppError(404, "Endpoint not found");
  } catch (error) {
    if (originalFile) {
      const failure = error instanceof AppError ? error : null;
      if (!failure && !req.signal.aborted) console.error("[original-file] request-failed");
      return NextResponse.json(
        { error: failure?.message ?? "Original file storage is temporarily unavailable" },
        { status: failure?.status ?? 503, headers: { "Cache-Control": privateFileCache } },
      );
    }
    if (error instanceof ConfigurationError)
      return json({ error: error.message, hint: error.hint }, 503, timingHeaders());
    if (error instanceof AppError)
      return json({ error: error.message }, error.status, timingHeaders());
    if (error instanceof z.ZodError)
      return json({ error: error.issues[0]?.message || "Invalid input" }, 400, timingHeaders());
    console.error("[api] unhandled error", path[0], method);
    return json(
      {
        error:
          "Service unavailable. The server hit an unexpected error while handling this request.",
      },
      503,
      timingHeaders(),
    );
  }
}
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
