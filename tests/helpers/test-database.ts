import { randomBytes } from "node:crypto";
import { connection, db, setup } from "../../lib/db";

const standaloneDatabasePattern = /^shebamed_test_[a-f0-9]{12}$/i;
const runDatabasePattern = /^shebamed_test_run_[a-f0-9]{20}$/i;
let activeDatabaseName: string | null = null;

function assertSafeTestDatabaseName(name: string, uri: string) {
  if (!standaloneDatabasePattern.test(name) && !runDatabasePattern.test(name))
    throw new Error("Refusing to use a MongoDB database outside the test namespace.");
  const uriDatabase = decodeURIComponent(new URL(uri).pathname.slice(1));
  const protectedDatabase =
    process.env.SHEBAMED_PROTECTED_DB_NAME ||
    process.env.MONGODB_DB_NAME ||
    uriDatabase ||
    "shebamed";
  if (name === protectedDatabase)
    throw new Error("Refusing to use the configured application database for tests.");
}

export async function prepareTestDatabase() {
  const uri = process.env.TEST_MONGODB_URI;
  if (!uri) throw new Error("TEST_MONGODB_URI is required for MongoDB integration tests.");

  const sharedName = process.env.SHEBAMED_TEST_DB_NAME;
  const name = sharedName ?? `shebamed_test_${randomBytes(6).toString("hex")}`;
  assertSafeTestDatabaseName(name, uri);

  process.env.MONGODB_URI = uri;
  process.env.MONGODB_DB_NAME = name;
  activeDatabaseName = name;

  const database = await db();
  if (sharedName) {
    const collections = await database.listCollections().toArray();
    for (const collection of collections) {
      if (
        collection.type !== "collection" ||
        collection.name.startsWith("system.") ||
        collection.name === "__shebamed_test_run"
      )
        continue;
      const current = database.collection(collection.name);
      await current.deleteMany({});
      if (!collection.name.startsWith("medical_files."))
        await current.dropIndexes();
    }
  }
  await setup();
}

export async function cleanupTestDatabase() {
  const name = activeDatabaseName;
  activeDatabaseName = null;
  if (!name) return;

  const uri = process.env.TEST_MONGODB_URI;
  if (!uri || process.env.MONGODB_URI !== uri)
    throw new Error("Refusing test database cleanup without the TEST_MONGODB_URI connection.");
  assertSafeTestDatabaseName(name, uri);

  if (name === process.env.SHEBAMED_TEST_DB_NAME) return;
  await (await db()).dropDatabase();
  await connection().close();
}
