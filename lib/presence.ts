import type { Db, Document } from "mongodb";

export const PRESENCE_WINDOW_MS = 2 * 60 * 1000;

export async function recordHeartbeat(d: Db, user: Document) {
  const now = new Date();
  const collection = d.collection("presence");
  const userId = String(user._id);
  const existing = await collection.updateMany(
    { userId },
    { $set: { lastSeenAt: now, role: user.role } },
  );
  if (existing.matchedCount === 0) {
    try {
      await collection.insertOne({
        userId,
        firstSeenAt: now,
        lastSeenAt: now,
        role: user.role,
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      await collection.updateMany(
        { userId },
        { $set: { lastSeenAt: now, role: user.role } },
      );
    }
  }
  return { lastSeenAt: now };
}

export async function presenceStats(d: Db) {
  const threshold = new Date(Date.now() - PRESENCE_WINDOW_MS);
  const active = await d
    .collection("presence")
    .aggregate([
      { $match: { lastSeenAt: { $gt: threshold } } },
      {
        $lookup: {
          from: "users",
          let: { presenceUserId: "$userId" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: [{ $toString: "$_id" }, "$$presenceUserId"],
                },
                status: "ACTIVE",
              },
            },
            { $project: { role: 1 } },
          ],
          as: "account",
        },
      },
      { $unwind: "$account" },
      {
        $group: {
          _id: "$userId",
          role: { $first: "$account.role" },
        },
      },
      { $group: { _id: "$role", count: { $sum: 1 } } },
    ])
    .toArray();
  const counts: Record<string, number> = {
    PATIENT: 0,
    DOCTOR: 0,
    PHARMACY: 0,
  };
  for (const row of active) {
    if (typeof row._id === "string" && row._id in counts)
      counts[row._id] = Number(row.count);
  }
  return {
    total: counts.PATIENT + counts.DOCTOR + counts.PHARMACY,
    patients: counts.PATIENT,
    doctors: counts.DOCTOR,
    pharmacies: counts.PHARMACY,
    updatedAt: new Date(),
  };
}
