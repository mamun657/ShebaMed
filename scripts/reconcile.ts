import {
  reconcileOrphanDocuments,
  expireStaleJobs,
  documentProcessingSummary,
  backfillChunkMetadata,
} from "../lib/processing";
import { db, connection } from "../lib/db";
import { retryPendingRoomTerminations } from "../lib/telemedicine";

const requeued = await reconcileOrphanDocuments();
const stale = await expireStaleJobs();
const repaired = await backfillChunkMetadata();
const roomTerminations = await retryPendingRoomTerminations(await db());
const summary = await documentProcessingSummary();
console.log(
  `[reconcile] requeued ${requeued} document(s), released ${stale} stale lease(s)`,
);
console.log(`[reconcile] backfilled metadata on ${repaired} chunk(s)`);
console.log("[reconcile] room terminations:", JSON.stringify(roomTerminations));
console.log(
  "[reconcile] document statuses:",
  JSON.stringify(summary),
);
await connection().close();
process.exit(0);
