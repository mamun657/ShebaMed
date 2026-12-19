import type { Db } from "mongodb";
import { z } from "zod";
import { connection } from "./db";
import { AppError, oid } from "./security";

const pharmacyReviewSchema = z.object({
  id: z.string(),
  decision: z.enum(["APPROVED", "REJECTED", "REOPENED"]),
  reason: z.string().trim().min(5).max(500).optional(),
});

export async function reviewPharmacy(
  d: Db,
  adminId: string,
  input: unknown,
) {
  const body = pharmacyReviewSchema.parse(input);
  if (body.decision !== "APPROVED" && !body.reason)
    throw new AppError(400, "A reason is required for rejection or reopening.");

  const session = connection().startSession();
  try {
    await session.withTransaction(async () => {
      const pharmacy = await d
        .collection("users")
        .findOne({ _id: oid(body.id), role: "PHARMACY" }, { session });
      if (!pharmacy) throw new AppError(404, "Pharmacy not found");
      if (pharmacy.status !== "ACTIVE")
        throw new AppError(409, "Only active pharmacy accounts can be reviewed.");
      const previousStatus = String(pharmacy.professionalStatus ?? "PENDING");
      if (previousStatus === body.decision) return;
      if (body.decision === "REOPENED") {
        if (!["APPROVED", "REJECTED"].includes(previousStatus))
          throw new AppError(
            409,
            "Only an approved or rejected pharmacy review can be reopened.",
          );
      } else if (!["PENDING", "REOPENED"].includes(previousStatus)) {
        throw new AppError(
          409,
          "Reopen this pharmacy review before changing its decision.",
        );
      }

      const now = new Date();
      const updated = await d.collection("users").updateOne(
        { _id: pharmacy._id, professionalStatus: pharmacy.professionalStatus },
        {
          $set: {
            professionalStatus: body.decision,
            reviewedAt: now,
            reviewedBy: adminId,
            reviewReason: body.reason ?? null,
            updatedAt: now,
          },
        },
        { session },
      );
      if (!updated.matchedCount)
        throw new AppError(409, "Pharmacy review changed. Refresh and retry.");
      if (body.decision === "REJECTED")
        await d.collection("pharmacy_access_grants").updateMany(
          { pharmacyUserId: body.id, revokedAt: null },
          {
            $set: {
              revokedAt: now,
              revocationReason: "PHARMACY_VERIFICATION_REJECTED",
            },
          },
          { session },
        );
      await d.collection("audit_events").insertOne(
        {
          actorId: adminId,
          action: `PHARMACY_${body.decision}`,
          targetId: body.id,
          metadata: {
            previousStatus,
            newStatus: body.decision,
            reason: body.reason ?? null,
          },
          createdAt: now,
        },
        { session },
      );
    });
  } finally {
    await session.endSession();
  }
  return `PHARMACY_${body.decision}`;
}

export async function pharmacyReviewEvents(d: Db, pharmacyId: string) {
  const events = await d
    .collection("audit_events")
    .find({
      targetId: pharmacyId,
      action: { $in: ["PHARMACY_APPROVED", "PHARMACY_REJECTED", "PHARMACY_REOPENED"] },
    })
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();
  return events.map((event) => ({
    action: event.action,
    actorId: event.actorId,
    createdAt: event.createdAt,
    reason: (event.metadata as { reason?: string } | undefined)?.reason ?? null,
  }));
}
