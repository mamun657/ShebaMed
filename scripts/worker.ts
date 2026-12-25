import { randomUUID } from "node:crypto";
import {
  processNext,
  reconcileOrphanDocuments,
  expireStaleJobs,
  backfillChunkMetadata,
  backfillMedicalGraph,
  workerHeartbeatMs,
} from "../lib/processing";
import { db, connection } from "../lib/db";
import { dispatchDueReminders } from "../lib/medadhere-reminders";
import { vapidConfig } from "../lib/web-push";
import { retryPendingRoomTerminations } from "../lib/telemedicine";

const medicationReminderIntervalMs = 30 * 1000;
const roomTerminationIntervalMs = 15 * 1000;

const workerId = `worker-${process.pid}-${randomUUID().slice(0, 8)}`;
let running = true;
let lastMedicationReminderAt: Date | null = null;
let lastMedicationReminderErrorAt: Date | null = null;

function log(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, event, workerId, ...fields }));
}

const stop = (signal: string) => {
  log("info", "shutdown_requested", { signal });
  running = false;
};
process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  log("error", "unhandled_rejection", { errorName: reason instanceof Error ? reason.name : "UnknownError" });
  process.exitCode = 1;
  running = false;
});
process.on("uncaughtException", (error) => {
  log("error", "uncaught_exception", { errorName: error.name });
  process.exitCode = 1;
  running = false;
});

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function heartbeat() {
  try {
    const d = await db();
    await d.collection("worker_heartbeats").updateOne(
      { workerId },
      {
        $set: {
          workerId,
          lastSeenAt: new Date(),
          status: "RUNNING",
          lastMedicationReminderAt,
          lastMedicationReminderErrorAt,
        },
        $setOnInsert: { startedAt: new Date() },
      },
      { upsert: true },
    );
  } catch (error) {
    log("error", "heartbeat_failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
  }
}

async function main() {
  log("info", "worker_started", {
    mongodbUriConfigured: !!process.env.MONGODB_URI,
    mongodbDatabaseConfigured: !!process.env.MONGODB_DB_NAME,
    vapidConfigured: !!vapidConfig(),
  });
  if (!vapidConfig()) log("warn", "web_push_not_configured");
  await heartbeat();
  const beat = setInterval(() => void heartbeat(), workerHeartbeatMs);
  beat.unref();
  let remindersRunning = false;
  const runReminderSweep = async () => {
    if (remindersRunning) return;
    remindersRunning = true;
    try {
      const result = await dispatchDueReminders(await db());
      lastMedicationReminderAt = new Date();
      if (result.created || result.pushAccepted || result.pushFailed || result.retried)
        log("info", "medication_reminders_dispatched", { ...result });
    } catch (error) {
      lastMedicationReminderAt = new Date();
      lastMedicationReminderErrorAt = new Date();
      log("error", "medication_reminder_dispatch_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    } finally {
      remindersRunning = false;
      await heartbeat();
    }
  };
  void runReminderSweep();
  const reminders = setInterval(() => void runReminderSweep(), medicationReminderIntervalMs);
  reminders.unref();
  const requeued = await reconcileOrphanDocuments().catch((error) => {
    log("error", "orphan_reconciliation_failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return 0;
  });
  if (requeued)
    log("info", "orphan_documents_requeued", { count: requeued });
  const repaired = await backfillChunkMetadata().catch((error) => {
    log("error", "chunk_metadata_backfill_failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    return 0;
  });
  if (repaired)
    log("info", "chunk_metadata_repaired", { count: repaired });
  const graphIndexed = await backfillMedicalGraph().catch((error) => {
    log("error", "medical_graph_backfill_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return 0;
  });
  if (graphIndexed)
    log("info", "medical_graph_backfilled", { count: graphIndexed });
  let roomTerminationsRunning = false;
  const roomTerminations = setInterval(() => {
    if (roomTerminationsRunning) return;
    roomTerminationsRunning = true;
    void db()
      .then((d) => retryPendingRoomTerminations(d))
      .then((result) => {
        if (result.terminated || result.failed)
          log("info", "room_terminations_processed", result);
      })
      .catch((error) => log("error", "room_termination_retry_failed", { errorName: error instanceof Error ? error.name : "UnknownError" }))
      .finally(() => {
        roomTerminationsRunning = false;
      });
  }, roomTerminationIntervalMs);
  roomTerminations.unref();
  let idleTicks = 0;
  let consecutiveErrors = 0;
  while (running) {
    try {
      const worked = await processNext(workerId);
      consecutiveErrors = 0;
      if (worked) {
        idleTicks = 0;
        continue;
      }
      idleTicks += 1;
      if (idleTicks % 15 === 0) {
        await expireStaleJobs();
        await reconcileOrphanDocuments();
      }
      await sleep(2000);
    } catch (error) {
      consecutiveErrors += 1;
      log("error", "worker_loop_failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
      const backoff = Math.min(30000, 1000 * 2 ** Math.min(consecutiveErrors, 5));
      await sleep(backoff);
    }
  }
  clearInterval(beat);
  clearInterval(reminders);
  clearInterval(roomTerminations);
  try {
    const d = await db();
    await d.collection("worker_heartbeats").updateOne(
      { workerId },
      { $set: { status: "STOPPED", lastSeenAt: new Date() } },
    );
  } catch (error) {
    log("error", "shutdown_heartbeat_failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
  }
  log("info", "worker_stopped", { exitCode: process.exitCode ?? 0 });
  try {
    await connection().close();
  } catch (error) {
    log("error", "database_disconnect_failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
    process.exitCode = 1;
  }
  process.exit(process.exitCode ?? 0);
}

void main();
