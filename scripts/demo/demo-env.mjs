// Shared demo environment builder. All demo scripts run via
//   node --env-file=.env.local --import tsx scripts/demo/<script>.mjs
// so process.env already carries .env.local. The demo MUST use the
// TEST_MONGODB_URI server with its own shebamed_demo_* database — never
// the application's real MONGODB_URI/MONGODB_DB_NAME.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const DEMO_DB_NAME = "shebamed_demo_telemedicine";
export const demoDir = join(root, "test-results", "demos");
export const workDir = join(demoDir, "work");
export const toolsDir = join(root, ".tools", "demo");

export function fail(message) {
  console.error(`demo: ${message}`);
  process.exit(1);
}

export function livekitDevEnv() {
  const path = join(root, ".tools", "livekit", "dev.env");
  if (!existsSync(path)) fail(".tools/livekit/dev.env not found.");
  const env = Object.fromEntries(
    readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => {
        const i = line.indexOf("=");
        return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
      }),
  );
  if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET)
    fail(".tools/livekit/dev.env is missing LIVEKIT_* credentials.");
  return env;
}

// Environment for the demo app server AND for seeding scripts that touch
// lib/* (db() is lazy, so setting process.env first is enough).
export function demoEnv() {
  const testUri = process.env.TEST_MONGODB_URI;
  if (!testUri) fail("TEST_MONGODB_URI is not set (load .env.local).");
  // Hard guard: the demo DB name must carry the shebamed_demo_ prefix and
  // must differ from the application's real MONGODB_DB_NAME. The URIs may
  // legitimately be equal (same cluster) — isolation comes from the name.
  if (!DEMO_DB_NAME.startsWith("shebamed_demo_"))
    fail(`unsafe DB name ${DEMO_DB_NAME}`);
  if (process.env.MONGODB_DB_NAME === DEMO_DB_NAME)
    fail("demo DB name equals the real MONGODB_DB_NAME — refusing.");
  const livekit = livekitDevEnv();
  return {
    MONGODB_URI: testUri,
    MONGODB_DB_NAME: DEMO_DB_NAME,
    TELEMEDICINE_ENABLED: "true",
    LIVEKIT_URL: livekit.LIVEKIT_URL,
    LIVEKIT_API_KEY: livekit.LIVEKIT_API_KEY,
    LIVEKIT_API_SECRET: livekit.LIVEKIT_API_SECRET,
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    NEXT_TELEMETRY_DISABLED: "1",
  };
}
