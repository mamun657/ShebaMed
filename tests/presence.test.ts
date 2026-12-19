import { describe, expect, it } from "vitest";
import type { Db } from "mongodb";
import {
  presenceStats,
  recordHeartbeat,
  PRESENCE_WINDOW_MS,
} from "../lib/presence";

describe("presence heartbeat", () => {
  it("updates every legacy heartbeat for an account", async () => {
    const updated: unknown[] = [];
    const d = {
      collection: () => ({
        updateMany: async (filter: unknown, update: unknown) => {
          updated.push({ filter, update });
          return { matchedCount: 2 };
        },
      }),
    } as unknown as Db;
    const result = await recordHeartbeat(d, {
      _id: "user-id",
      role: "PATIENT",
    });
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      filter: { userId: "user-id" },
      update: { $set: { role: "PATIENT" } },
    });
    expect(result.lastSeenAt).toBeInstanceOf(Date);
  });

  it("inserts the first heartbeat when an account has no existing rows", async () => {
    const inserted: unknown[] = [];
    const d = {
      collection: () => ({
        updateMany: async () => ({ matchedCount: 0 }),
        insertOne: async (document: unknown) => {
          inserted.push(document);
        },
      }),
    } as unknown as Db;
    await recordHeartbeat(d, { _id: "user-id", role: "PATIENT" });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      userId: "user-id",
      role: "PATIENT",
    });
  });

  it("counts duplicated heartbeat rows once per active account", async () => {
    let pipeline: unknown[] = [];
    const d = {
      collection: () => ({
        aggregate: (stages: unknown[]) => {
          pipeline = stages;
          return { toArray: async () => [{ _id: "PATIENT", count: 1 }] };
        },
      }),
    } as unknown as Db;
    await expect(presenceStats(d)).resolves.toMatchObject({
      total: 1,
      patients: 1,
    });
    expect(pipeline).toContainEqual({
      $group: { _id: "$userId", role: { $first: "$account.role" } },
    });
  });

  it("defines the online window as two minutes", () => {
    expect(PRESENCE_WINDOW_MS).toBe(120_000);
  });
});
