export type MedAdhereSyncState = "Online" | "Offline" | "Sync Pending" | "Syncing" | "Synced" | "Sync Failed";

export type MedAdhereOperation =
  | {
      operationId: string;
      type: "DOSE_STATUS";
      doseId: string;
      status: "TAKEN" | "SKIPPED" | "PENDING";
      notes: string;
      createdAt: string;
      attempts: number;
    }
  | {
      operationId: string;
      type: "DOSE_SNOOZE";
      doseId: string;
      minutes: 10 | 30 | 60;
      createdAt: string;
      attempts: number;
    }
  | {
      operationId: string;
      type: "NOTIFICATION_READ";
      ids: string[];
      createdAt: string;
      attempts: number;
    };

const databaseName = "shebamed-medadhere";
const databaseVersion = 1;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) {
      reject(new Error("IndexedDB is unavailable."));
      return;
    }
    const request = indexedDB.open(databaseName, databaseVersion);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("schedules"))
        database.createObjectStore("schedules", { keyPath: "date" });
      if (!database.objectStoreNames.contains("operations"))
        database.createObjectStore("operations", { keyPath: "operationId" });
      if (!database.objectStoreNames.contains("metadata"))
        database.createObjectStore("metadata", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage."));
  });
}

async function transaction<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(stores, mode);
    let result!: T;
    let failed = false;
    tx.oncomplete = () => {
      database.close();
      resolve(result);
    };
    tx.onabort = () => {
      failed = true;
      database.close();
      reject(tx.error ?? new Error("Offline storage transaction failed."));
    };
    tx.onerror = () => {
      failed = true;
    };
    void work(tx)
      .then((value) => {
        result = value;
        if (failed) return;
      })
      .catch((error) => {
        tx.abort();
        reject(error);
      });
  });
}

export async function cacheMedAdhereSchedule(data: unknown, date: string) {
  await transaction(["schedules", "metadata"], "readwrite", (tx) =>
    new Promise<void>((resolve, reject) => {
      tx.objectStore("schedules").put({ date, data, cachedAt: new Date().toISOString() });
      tx.objectStore("metadata").put({ key: "lastSyncedAt", value: new Date().toISOString() });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Could not cache schedule."));
    }),
  ).catch(() => undefined);
}

export async function readCachedMedAdhereSchedule(date: string): Promise<unknown | null> {
  try {
    const database = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = database.transaction("schedules", "readonly");
      const request = tx.objectStore("schedules").get(date);
      request.onsuccess = () => resolve(request.result?.data ?? null);
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => database.close();
    });
  } catch {
    return null;
  }
}

export type MedAdhereOperationInput =
  | {
      type: "DOSE_STATUS";
      doseId: string;
      status: "TAKEN" | "SKIPPED" | "PENDING";
      notes: string;
    }
  | {
      type: "DOSE_SNOOZE";
      doseId: string;
      minutes: 10 | 30 | 60;
    }
  | {
      type: "NOTIFICATION_READ";
      ids: string[];
    };

export async function queueMedAdhereOperation(operation: MedAdhereOperationInput) {
  const complete = {
    ...operation,
    operationId: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    attempts: 0,
  } as MedAdhereOperation;
  await transaction(["operations"], "readwrite", (tx) =>
    new Promise<void>((resolve, reject) => {
      tx.objectStore("operations").put(complete);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Could not queue operation."));
    }),
  );
  return complete;
}

export async function pendingMedAdhereOperations(): Promise<MedAdhereOperation[]> {
  try {
    const database = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = database.transaction("operations", "readonly");
      const request = tx.objectStore("operations").getAll();
      request.onsuccess = () => resolve((request.result as MedAdhereOperation[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => database.close();
    });
  } catch {
    return [];
  }
}

export async function getMedAdhereSyncMetadata() {
  try {
    const database = await openDatabase();
    return await new Promise<{ lastSyncedAt: string | null }>((resolve, reject) => {
      const tx = database.transaction("metadata", "readonly");
      const request = tx.objectStore("metadata").get("lastSyncedAt");
      request.onsuccess = () => resolve({ lastSyncedAt: request.result?.value ?? null });
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => database.close();
    });
  } catch {
    return { lastSyncedAt: null };
  }
}

export async function syncPendingMedAdhereOperations(): Promise<{ synced: number; failed: number }> {
  if (!navigator.onLine) return { synced: 0, failed: 0 };
  const operations = await pendingMedAdhereOperations();
  let synced = 0;
  let failed = 0;
  for (const operation of operations) {
    try {
      const headers: HeadersInit = {
        "Content-Type": "application/json",
        "Idempotency-Key": operation.operationId,
      };
      let path = "";
      let body: unknown;
      if (operation.type === "DOSE_STATUS") {
        path = `/api/medadhere/doses/${operation.doseId}/status`;
        body = { status: operation.status, notes: operation.notes };
      } else if (operation.type === "DOSE_SNOOZE") {
        path = `/api/medadhere/doses/${operation.doseId}/snooze`;
        body = { minutes: operation.minutes };
      } else {
        path = "/api/medadhere/notifications/read";
        body = { ids: operation.ids };
      }
      const response = await fetch(path, { method: "POST", credentials: "same-origin", headers, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Sync failed (${response.status})`);
      await transaction(["operations", "metadata"], "readwrite", (tx) =>
        new Promise<void>((resolve, reject) => {
          tx.objectStore("operations").delete(operation.operationId);
          tx.objectStore("metadata").put({ key: "lastSyncedAt", value: new Date().toISOString() });
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        }),
      );
      synced += 1;
    } catch {
      failed += 1;
      await transaction(["operations"], "readwrite", (tx) =>
        new Promise<void>((resolve, reject) => {
          tx.objectStore("operations").put({ ...operation, attempts: operation.attempts + 1 });
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        }),
      ).catch(() => undefined);
    }
  }
  return { synced, failed };
}

