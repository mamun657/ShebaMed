import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const testUri = process.env.TEST_MONGODB_URI;
const runDatabaseName = `shebamed_test_run_${randomBytes(10).toString("hex")}`;
const databasePattern = /^shebamed_test_run_[a-f0-9]{20}$/i;
let databaseModule;
let exitCode = 1;

function databaseFromUri(uri) {
  return decodeURIComponent(new URL(uri).pathname.slice(1));
}

try {
  const childEnv = { ...process.env };
  if (testUri) {
    const protectedDatabase =
      process.env.MONGODB_DB_NAME || databaseFromUri(testUri) || "shebamed";
    if (runDatabaseName === protectedDatabase)
      throw new Error("Generated test database matches the configured application database.");

    process.env.MONGODB_URI = testUri;
    process.env.MONGODB_DB_NAME = runDatabaseName;
    process.env.SHEBAMED_TEST_DB_NAME = runDatabaseName;
    process.env.SHEBAMED_PROTECTED_DB_NAME = protectedDatabase;
    childEnv.MONGODB_URI = testUri;
    childEnv.MONGODB_DB_NAME = runDatabaseName;
    childEnv.SHEBAMED_TEST_DB_NAME = runDatabaseName;
    childEnv.SHEBAMED_PROTECTED_DB_NAME = protectedDatabase;

    databaseModule = await import("../lib/db.ts");
    const database = await databaseModule.db();
    await database.collection("__shebamed_test_run").insertOne({
      _id: "active",
      startedAt: new Date(),
      processId: process.pid,
    });
  } else {
    delete childEnv.MONGODB_URI;
    delete childEnv.MONGODB_DB_NAME;
  }

  const vitest = join(root, "node_modules", "vitest", "vitest.mjs");
  exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [vitest, "run", ...process.argv.slice(2)], {
      cwd: root,
      env: childEnv,
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  if (testUri && databaseModule && databasePattern.test(runDatabaseName)) {
    try {
      if (
        process.env.MONGODB_URI !== testUri ||
        process.env.MONGODB_DB_NAME !== runDatabaseName
      )
        throw new Error("Refusing to drop a database outside this test run.");
      await (await databaseModule.db()).dropDatabase();
    } catch (error) {
      console.error("Could not safely remove the isolated test database:", error);
      exitCode = 1;
    }
    try {
      await databaseModule.connection().close();
    } catch (error) {
      console.error("Could not close the isolated test database connection:", error);
      exitCode = 1;
    }
  }
}

process.exitCode = exitCode;
