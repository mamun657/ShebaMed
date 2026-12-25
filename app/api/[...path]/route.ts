import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import argon2 from "argon2";
import { z } from "zod";
import { Document, ObjectId } from "mongodb";
import { performance } from "node:perf_hooks";
import { ConfigurationError, db, connection, ensureSchemaForRuntime, bucket } from "@/lib/db";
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
import { deleteMedicalGraphDocument, ingestMedicalGraph } from "@/lib/medical-graph";
import { conversationTurnSchema } from "@/lib/ai-conversation";
import {
  isAzureTtsEnabled,
  isExternalTtsEnabled,
  isGroqTranscriptionEnabled,
  isGroqTtsEnabled,
  MAX_TRANSCRIPTION_BYTES,
  MAX_TTS_CHARS,
  synthesizeAzureSpeech,
  synthesizeGroqSpeech,
  transcribeAudio,
} from "@/lib/voice";
import {
  createSharingCode,
  requestAccess,
  doctorRequestedCapabilitiesSchema,
  requestPharmacyAccess,
  decideAccess,
} from "@/lib/access";
import {
  bmdcStatus,
  decideBmdcVerification,
  listVerifiedDoctors,
  requireVerifiedDoctor,
  reopenDoctorReview,
  reviewDoctor,
} from "@/lib/doctor-verification";
import {
  pharmacyReviewEvents,
  reviewPharmacy,
} from "@/lib/pharmacy-verification";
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
import { isReportDate } from "@/lib/record-dates";
import { normalizeProfilePicture, MAX_PROFILE_PICTURE_BYTES, MAX_PROFILE_PICTURE_OUTPUT_BYTES } from "@/lib/profile-picture";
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
import {
  createPulseMeasurement,
  listPulseMeasurements,
  pulseHistoryDays,
  pulseMeasurementInputSchema,
  requirePulsePatient,
  type PulseMeasurementDocument,
} from "@/lib/pulse-measurements";
import {
  adminChangeUserStatus,
  adminCreateUser,
  adminDeleteUser,
  adminEditUser,
  publicAdminUser,
} from "@/lib/admin-users";
import {
  getPlatformSettings,
  assertLoginAllowed,
  updatePlatformSettings,
} from "@/lib/platform-control";
import { presenceStats, recordHeartbeat } from "@/lib/presence";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const safeText = (max: number) =>
  z.string().trim().max(max).refine(
    (value) => !/[<>]/.test(value),
    "HTML and script-like characters are not allowed",
  );
const patientMetadataSchema = z.object({
  reportTitle: safeText(200),
  doctorName: safeText(150),
  facilityName: safeText(200),
  reportDate: z.string().max(10).nullable()
    .refine((value) => value === null || isReportDate(value), "Enter a valid report date"),
  reasonForReport: safeText(1000),
  relatedConditions: safeText(500),
  additionalNotes: safeText(2000),
});
const json = (data: unknown, status = 200, extraHeaders?: Record<string, string>) =>
  NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...extraHeaders },
  });
function profilePictureObjectId(value: unknown) {
  if (value instanceof ObjectId) return value;
  return typeof value === "string" && ObjectId.isValid(value)
    ? new ObjectId(value)
    : null;
}
async function deleteProfilePictureFile(reference: unknown) {
  const fileId = profilePictureObjectId(reference);
  if (!fileId) {
    console.warn("[profile-picture] gridfs-cleanup-failed", { code: "invalid-reference" });
    return false;
  }
  try {
    await (await bucket()).delete(fileId);
    return true;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "unknown";
    console.warn("[profile-picture] gridfs-cleanup-failed", {
      code,
    });
    return false;
  }
}
async function boundedFormData(
  req: Request,
  maxBytes: number,
  tooLargeMessage = "Recording is too large. Keep it under 10 MB.",
) {
  if (!req.body) throw new AppError(400, "A file is required.");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new AppError(413, tooLargeMessage);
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
      if (user)
        assertLoginAllowed(await getPlatformSettings(d), user.role);
      else
        assertLoginAllowed(await getPlatformSettings(d), "PATIENT");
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
    if (route === "profile/photo" && method === "GET") {
      await rateLimit(`profile-picture-read:${uid}`, 120, 15);
      const fileId = profilePictureObjectId(user.profilePicture?.fileId);
      if (!fileId) throw new AppError(404, "Profile photo not found.");
      const storage = await bucket();
      const stored = await storage.find({ _id: fileId }).limit(1).next();
      if (
        !stored ||
        stored.metadata?.purpose !== "profile-picture" ||
        stored.metadata?.userId !== uid ||
        stored.metadata?.contentType !== "image/jpeg" ||
        stored.length < 1 ||
        stored.length > MAX_PROFILE_PICTURE_OUTPUT_BYTES
      )
        throw new AppError(404, "Profile photo not found.");
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of storage.openDownloadStream(fileId)) {
        const part = Buffer.from(chunk);
        total += part.length;
        if (total > MAX_PROFILE_PICTURE_OUTPUT_BYTES)
          throw new AppError(503, "Profile photo storage is unavailable.");
        chunks.push(part);
      }
      if (total !== stored.length)
        throw new AppError(503, "Profile photo storage is unavailable.");
      const headers = new Headers({
        "Cache-Control": "private, no-store",
        "Content-Type": "image/jpeg",
        "Content-Length": String(total),
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      });
      return new Response(new Uint8Array(Buffer.concat(chunks)), { headers });
    }
    if (route === "profile/photo" && method === "POST") {
      await rateLimit(`profile-picture-write:${uid}`, 10);
      const form = await boundedFormData(
        req,
        MAX_PROFILE_PICTURE_BYTES + 64 * 1024,
        "Profile pictures must be 5 MB or smaller.",
      );
      const file = form.get("file");
      if (!(file instanceof File)) throw new AppError(400, "Choose a profile photo.");
      if (file.size > MAX_PROFILE_PICTURE_BYTES)
        throw new AppError(413, "Profile pictures must be 5 MB or smaller.");
      const processed = await normalizeProfilePicture(
        Buffer.from(await file.arrayBuffer()),
        file.type,
        file.name,
      );
      const storage = await bucket();
      const stream = storage.openUploadStream("profile-picture.jpg", {
        metadata: {
          purpose: "profile-picture",
          userId: uid,
          contentType: "image/jpeg",
        },
      });
      try {
        await new Promise<void>((resolve, reject) => {
          stream.once("finish", resolve);
          stream.once("error", reject);
          stream.end(processed);
        });
      } catch (error) {
        await deleteProfilePictureFile(stream.id);
        throw error;
      }
      const previousReference = user.profilePicture?.fileId ?? null;
      const updatedAt = new Date();
      const updateFilter: Document = {
        _id: user._id,
        "profilePicture.fileId": previousReference,
      };
      try {
        const result = await d.collection("users").updateOne(updateFilter, {
          $set: {
            profilePicture: {
              fileId: stream.id,
              mime: "image/jpeg",
              size: processed.length,
              updatedAt,
            },
            updatedAt,
          },
        });
        if (!result.matchedCount)
          throw new AppError(409, "Your profile photo changed. Refresh and try again.");
      } catch (error) {
        await deleteProfilePictureFile(stream.id);
        throw error;
      }
      const cleanupPending = previousReference
        ? !(await deleteProfilePictureFile(previousReference))
        : false;
      await audit(uid, "PROFILE_PICTURE_UPDATED", uid);
      return json(
        { updatedAt: updatedAt.toISOString(), cleanupPending },
        201,
      );
    }
    if (route === "profile/photo" && method === "DELETE") {
      await rateLimit(`profile-picture-write:${uid}`, 10);
      const previousReference = user.profilePicture?.fileId;
      if (!previousReference) return json({ removed: false, cleanupPending: false });
      const result = await d.collection("users").updateOne(
        { _id: user._id, "profilePicture.fileId": previousReference },
        { $unset: { profilePicture: "" }, $set: { updatedAt: new Date() } },
      );
      if (!result.matchedCount)
        throw new AppError(409, "Your profile photo changed. Refresh and try again.");
      const cleanupPending = !(await deleteProfilePictureFile(previousReference));
      await audit(uid, "PROFILE_PICTURE_REMOVED", uid);
      return json({ removed: true, cleanupPending });
    }
    if (route === "auth/heartbeat" && method === "POST") {
      await rateLimit(`presence:${uid}`, 30, 1);
      return json(await recordHeartbeat(d, user));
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
    if (path[0] === "pulse") {
      requirePulsePatient(user.role);
      await ensureSchemaForRuntime();
      if (route === "pulse/measurements" && method === "GET") {
        await rateLimit(`pulse-history:${uid}`, 60, 1);
        const days = pulseHistoryDays(req.nextUrl.searchParams.get("days"));
        return json({ measurements: await listPulseMeasurements(d, uid, days) });
      }
      if (route === "pulse/measurements" && method === "POST") {
        await rateLimit(`pulse-measurement:${uid}`, 10, 1);
        const input = pulseMeasurementInputSchema.parse(await read());
        const result = await createPulseMeasurement(
          d.collection<PulseMeasurementDocument>("pulse_measurements"),
          uid,
          input,
        );
        await audit(
          uid,
          result.duplicate ? "PULSE_MEASUREMENT_RETRY" : "PULSE_MEASUREMENT_CREATED",
          uid,
        );
        return json(
          { id: String(result.measurement._id), duplicate: result.duplicate },
          result.duplicate ? 200 : 201,
        );
      }
      throw new AppError(404, "Pulse endpoint not found");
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
        const [
          users,
          patients,
          doctors,
          pharmacies,
          pending,
          suspended,
          deleted,
          storage,
          failedJobs,
          presence,
          platform,
        ] = await Promise.all([
          usersCollection.countDocuments(),
          usersCollection.countDocuments({ role: "PATIENT" }),
          usersCollection.countDocuments({ role: "DOCTOR" }),
          usersCollection.countDocuments({ role: "PHARMACY" }),
          usersCollection.countDocuments({
            role: { $in: ["DOCTOR", "PHARMACY"] },
            professionalStatus: { $in: ["PENDING", "REOPENED"] },
          }),
          usersCollection.countDocuments({ status: "SUSPENDED" }),
          usersCollection.countDocuments({ status: "DELETED" }),
          d.collection("storage_usage").findOne({ key: "global" }),
          d.collection("processing_jobs").countDocuments({ status: "FAILED" }),
          presenceStats(d),
          getPlatformSettings(d),
        ]);
        return json({
          users,
          patients,
          doctors,
          pharmacies,
          pending,
          suspended,
          deleted,
          storage,
          failedJobs,
          presence,
          platform,
        });
      }
      if (sub === "users" && method === "GET")
        {
          const searchParams = req.nextUrl.searchParams;
          const parsedPage = Number(searchParams.get("page") || "1");
          const page = Number.isSafeInteger(parsedPage) && parsedPage > 0
            ? parsedPage
            : 1;
          const parsedPageSize = Number(searchParams.get("pageSize") || "25");
          const pageSize = Number.isSafeInteger(parsedPageSize)
            ? Math.min(100, Math.max(10, parsedPageSize))
            : 25;
          const role = searchParams.get("role");
          const status = searchParams.get("status");
          const verification = searchParams.get("verification");
          const search = (searchParams.get("search") || "").trim();
          const filter: Document = {};
          if (role && ["PATIENT", "DOCTOR", "PHARMACY", "ADMIN"].includes(role))
            filter.role = role;
          if (status && ["ACTIVE", "SUSPENDED", "DELETED"].includes(status))
            filter.status = status;
          if (verification && ["PENDING", "VERIFIED", "UNVERIFIED"].includes(verification)) {
            const doctorQuery =
              verification === "VERIFIED"
                ? { "bmdcVerification.status": "VERIFIED" }
                : verification === "UNVERIFIED"
                  ? { "bmdcVerification.status": { $ne: "VERIFIED" } }
                  : null;
            const doctorIds = doctorQuery
              ? await d
                  .collection("doctor_profiles")
                  .find(doctorQuery, { projection: { userId: 1 } })
                  .map((profile) => String(profile.userId))
                  .toArray()
              : [];
            const pharmacyStatus =
              verification === "PENDING"
                ? "PENDING"
                : verification === "VERIFIED"
                  ? "APPROVED"
                  : { $nin: ["APPROVED", "PENDING"] };
            const pharmacies = await d
              .collection("users")
              .find(
                { role: "PHARMACY", professionalStatus: pharmacyStatus },
                { projection: { _id: 1 } },
              )
              .map((account) => account._id)
              .toArray();
            const doctorObjectIds = doctorIds
              .filter((id) => /^[a-f0-9]{24}$/i.test(id))
              .map((id) => oid(id));
            const alternatives: Document[] = [
              { role: "PHARMACY", _id: { $in: pharmacies } },
            ];
            if (verification === "PENDING")
              alternatives.push({
                role: "DOCTOR",
                professionalStatus: "PENDING",
              });
            else
              alternatives.push({
                role: "DOCTOR",
                _id: { $in: doctorObjectIds },
              });
            filter.$and = [...(filter.$and || []), { $or: alternatives }];
          }
          if (search) {
            const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const textFilter: Document[] = [
              { name: { $regex: escapedSearch, $options: "i" } },
              { shebamedId: { $regex: escapedSearch, $options: "i" } },
            ];
            const digits = search.replace(/\D/g, "");
            if (digits)
              textFilter.push({
                phoneE164: { $regex: digits, $options: "i" },
              });
            filter.$and = [
              ...(filter.$and || []),
              { $or: textFilter },
            ];
          }
          const collection = d.collection("users");
          const [users, total] = await Promise.all([
            collection
              .find(filter)
              .sort({ createdAt: -1, _id: -1 })
              .skip((page - 1) * pageSize)
              .limit(pageSize)
              .toArray(),
            collection.countDocuments(filter),
          ]);
          const enrichedUsers = await Promise.all(
            users.map(async (account) => {
              const profileCollection =
                account.role === "DOCTOR"
                  ? "doctor_profiles"
                  : account.role === "PHARMACY"
                    ? "pharmacy_profiles"
                    : account.role === "PATIENT"
                      ? "patient_profiles"
                      : null;
              const profile = profileCollection
                ? await d.collection(profileCollection).findOne(
                    { userId: String(account._id) },
                    {
                      projection: {
                        dateOfBirth: 1,
                        gender: 1,
                        registrationNumber: 1,
                        specialization: 1,
                        workplace: 1,
                        credentialDetails: 1,
                        pharmacyName: 1,
                        address: 1,
                        bmdcVerification: 1,
                      },
                    },
                  )
                : null;
              return { ...publicAdminUser(account), profile };
            }),
          );
          return json({
            users: enrichedUsers,
            page,
            pageSize,
            total,
            totalPages: Math.max(1, Math.ceil(total / pageSize)),
          });
        }
      if (sub === "users/create" && method === "POST")
        return json(await adminCreateUser(d, uid, await read()), 201);
      if (sub === "users/edit" && method === "POST")
        return json(await adminEditUser(d, uid, await read()));
      if (sub === "users/delete" && method === "POST") {
        const body = z
          .object({ id: z.string(), reason: z.string().trim().min(5).max(500) })
          .parse(await read());
        return json(await adminDeleteUser(d, uid, body.id, body.reason));
      }
      if (sub === "platform" && method === "GET")
        return json({ settings: await getPlatformSettings(d) });
      if (sub === "platform" && method === "POST")
        return json({
          settings: await updatePlatformSettings(d, uid, await read()),
        });
      if (sub === "access-control" && method === "GET")
        return json({ platform: await getPlatformSettings(d) });
      if (sub === "doctors" && method === "GET") {
        const doctors = await d
          .collection("users")
          .find({ role: "DOCTOR" })
          .sort({ createdAt: -1, _id: -1 })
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
                reviewedAt: u.reviewedAt ?? null,
                reviewedBy: u.reviewedBy ?? null,
                reviewReason: u.reviewReason ?? null,
                profile,
                bmdcStatus: bmdcStatus(profile),
                events: await d
                  .collection("doctor_verification_events")
                  .find({ doctorId: id })
                  .sort({ createdAt: -1, _id: -1 })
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
          .sort({ createdAt: -1, _id: -1 })
          .toArray();
        return json({
          pharmacies: await Promise.all(pharmacies.map(async (u) => ({
              ...publicUser(u),
              reviewedAt: u.reviewedAt ?? null,
              reviewedBy: u.reviewedBy ?? null,
              reviewReason: u.reviewReason ?? null,
              profile: await d
                .collection("pharmacy_profiles")
                .findOne({ userId: String(u._id) }),
              events: await pharmacyReviewEvents(d, String(u._id)),
            }))),
        });
      }
      if (sub === "review" && method === "POST") {
        const body = z
          .object({
            id: z.string(),
            decision: z.enum(["APPROVED", "REJECTED"]),
            reason: z.string().trim().min(5).max(500).optional(),
          })
          .parse(await read());
        await reviewDoctor(d, uid, body);
        return json({ ok: true });
      }
      if (sub === "review-reopen" && method === "POST")
        return json({
          action: await reopenDoctorReview(d, uid, await read()),
        });
      if (sub === "doctor-verification" && method === "POST") {
        await decideBmdcVerification(d, uid, await read());
        return json({ ok: true });
      }
      if (sub === "pharmacy-review" && method === "POST") {
        await reviewPharmacy(d, uid, await read());
        return json({ ok: true });
      }
      if (sub === "status" && method === "POST") {
        return json(await adminChangeUserStatus(d, uid, await read()));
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
      const body = z
        .object({
          code: z.string().min(10).max(100),
          requestedCapabilities: doctorRequestedCapabilitiesSchema.optional(),
        })
        .parse(await read());
      if (user.role === "DOCTOR")
        await requestAccess(user, body.code, body.requestedCapabilities);
      else if (user.role === "PHARMACY")
        await requestPharmacyAccess(user, body.code);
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
      const titleValue = form.get("title");
      const customTitle =
        typeof titleValue === "string" && titleValue.trim()
          ? safeText(200).parse(titleValue)
          : "";
      await authorize(user, patientId, uploadCapability);
      const pharmacyProfile =
        user.role === "PHARMACY"
          ? await d
              .collection("pharmacy_profiles")
              .findOne({ userId: uid })
          : null;
      const id = await storeDocument(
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
      );
      if (customTitle && user.role === "PATIENT") {
        const updatedAt = new Date();
        await d.collection("medical_documents").updateOne(
          { _id: oid(id), patientId: uid },
          {
            $set: {
              patientMetadata: {
                reportTitle: customTitle,
                doctorName: "",
                facilityName: "",
                reportDate: null,
                reasonForReport: "",
                relatedConditions: "",
                additionalNotes: "",
                updatedAt,
                updatedBy: uid,
              },
            },
          },
        );
        await audit(uid, "MEDICAL_RECORD_METADATA_UPDATED", id);
      }
      return json({ id }, 201);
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
      if (action === "metadata" && method === "PATCH") {
        if (user.role !== "PATIENT" || doc.patientId !== uid)
          throw new AppError(403, "Only the document owner can edit record metadata");
        if (!doc.fileId)
          throw new AppError(403, "Provider-authored records cannot be edited");
        if (doc.documentSource === "PHARMACY_UPLOAD")
          throw new AppError(403, "Pharmacy-uploaded records cannot be edited here");
        await rateLimit(`metadata:${uid}`, 30);
        const submitted = patientMetadataSchema.parse(await read());
        const updatedAt = new Date();
        const metadata = {
          ...submitted,
          updatedAt,
          updatedBy: uid,
        };
        const historyEntry = {
          metadata: submitted,
          updatedAt,
          updatedBy: uid,
        };
        const result = await d.collection("medical_documents").updateOne(
          { _id: doc._id, patientId: uid },
          {
            $set: {
              patientMetadata: metadata,
              patientMetadataHistory: [
                ...(Array.isArray(doc.patientMetadataHistory)
                  ? doc.patientMetadataHistory
                  : []),
                historyEntry,
              ].slice(-20),
            },
          },
        );
        if (!result.matchedCount) throw new AppError(404, "Record not found");
        await audit(uid, "MEDICAL_RECORD_METADATA_UPDATED", id);
        return json({
          record: {
            ...doc,
            patientMetadata: metadata,
          },
        });
      }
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
            if (confirmed.category !== "NON_MEDICAL")
              await ingestMedicalGraph(
                d,
                {
                  patientId: doc.patientId,
                  sourceDocumentId: id,
                  contentHash: doc.contentHash ?? digest(JSON.stringify(confirmed)),
                  verificationStatus: verification,
                  extractionMethod: "PATIENT_REVIEW",
                  extraction: confirmed,
                },
                session,
              );
            else await deleteMedicalGraphDocument(d, doc.patientId, id, session);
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
        ttsAvailable: isExternalTtsEnabled(),
        ttsLanguages: {
          English: isGroqTtsEnabled(),
          Bangla: isAzureTtsEnabled(),
        },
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
      if (!(audio instanceof File))
        throw new AppError(400, "Record a question before transcribing.");
      if (form.get("consent") !== "true")
        throw new AppError(
          400,
          "Confirm that you agree to send this recording for transcription.",
        );
      if (audio.size > MAX_TRANSCRIPTION_BYTES)
        throw new AppError(413, "Recording is too large. Keep it under 10 MB.");
      const languageField = form.get("language");
      const preferredLanguage = z
        .enum(["Auto", "English", "Bangla"])
        .catch("Auto")
        .parse(typeof languageField === "string" ? languageField : "Auto");
      return json({
        text: await transcribeAudio(
          await audio.arrayBuffer(),
          audio.type,
          req.signal,
          { language: preferredLanguage },
        ),
      });
    }
    if (route === "ai/speak" && method === "POST") {
      await rateLimit(`ai-tts:${uid}`, 60);
      await authorize(user, patientId, "QUERY_MEDICAL_HISTORY");
      const body = z
        .object({
          text: z
            .string()
            .min(1)
            .max(MAX_TTS_CHARS)
            .refine((text) => text.trim().length > 0),
          consent: z.literal(true),
          language: z.enum(["English", "Bangla"]),
        })
        .parse(await read());
      const audioBuffer =
        body.language === "English"
          ? await synthesizeGroqSpeech(body.text, req.signal)
          : await synthesizeAzureSpeech(body.text, "Bangla", req.signal);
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
        .refine((val) => val.sessionStart || val.question.trim().length >= 1, {
          message: "Enter a message or question.",
        })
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
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    console.error("[api] unhandled error", {
      path: route,
      method,
      error: errorMessage.replace(/dup key: \{[^}]+\}/i, "dup key: [redacted]"),
    });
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
