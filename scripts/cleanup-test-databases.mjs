import { connect } from "../lib/db.ts";

const testUri = process.env.TEST_MONGODB_URI;
if (!testUri) throw new Error("TEST_MONGODB_URI is required.");

const uriDatabase = decodeURIComponent(new URL(testUri).pathname.slice(1));
const protectedDatabases = new Set(
  [process.env.MONGODB_DB_NAME, uriDatabase].filter(Boolean),
);
const patterns = [
  /^shebamed_test_[a-f0-9]{12}$/i,
  /^shebamed_test_[a-f0-9]{16}$/i,
  /^shebamed_test_run_[a-f0-9]{20}$/i,
  /^shebamed_admin_test_[a-f0-9]{12}$/i,
  /^shebamed_pulse_test_[a-f0-9]{16}$/i,
  /^smp_[a-f0-9]{24}$/i,
];
const apply = process.argv.includes("--apply");

process.env.MONGODB_URI = testUri;
const client = await connect();
try {
  const databases =
    (await client.db("admin").admin().listDatabases({ nameOnly: true })).databases ??
    [];
  const candidates = databases
    .map(({ name }) => name)
    .filter((name) => patterns.some((pattern) => pattern.test(name)));
  const reviewed = [];

  for (const name of candidates) {
    if (protectedDatabases.has(name))
      throw new Error("A generated test database matches a protected application database.");
    if (/^shebamed_test_run_[a-f0-9]{20}$/i.test(name)) {
      const marker = await client
        .db(name)
        .collection("__shebamed_test_run")
        .findOne({ _id: "active" });
      const startedAt = new Date(marker?.startedAt).getTime();
      if (!Number.isFinite(startedAt) || Date.now() - startedAt < 24 * 60 * 60 * 1000)
        throw new Error("A test-run database is not verifiably stale; refusing cleanup.");
    }
    const collections = await client.db(name).listCollections({}, { nameOnly: true }).toArray();
    reviewed.push({ name, collectionCount: collections.length });
  }

  for (const { name, collectionCount } of reviewed) {
    console.log(`${apply ? "Dropping" : "Would drop"} ${name} (${collectionCount} collections)`);
    if (apply) await client.db(name).dropDatabase();
  }
  console.log(
    `${candidates.length} test database(s) ${apply ? "cleaned" : "found"}.`,
  );
  if (candidates.length && !apply)
    console.log("Review the list, ensure no tests are using these databases, then rerun with --apply.");
} finally {
  await client.close();
}
