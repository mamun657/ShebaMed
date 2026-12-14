// Starts the built app (`next start -p 3000`, default .next) with the demo
// env in the background. `--with-worker` also starts scripts/worker.ts with
// the same env. Forwards SIGINT/SIGTERM to children.
//   node --env-file=.env.local --import tsx scripts/demo/start-demo-server.mjs [--with-worker]
import { spawn } from "node:child_process";
import { join } from "node:path";
import { demoEnv, fail, root } from "./demo-env.mjs";

const env = demoEnv();
const serverEnv = { ...process.env, ...env };
const nextBin = join(root, "node_modules", "next", "dist", "bin", "next");

const children = [];
function start(cmd, args, label) {
  const child = spawn(cmd, args, {
    cwd: root,
    env: serverEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (c) => process.stdout.write(`[${label}] ${c}`));
  child.stderr.on("data", (c) => process.stderr.write(`[${label}] ${c}`));
  child.on("exit", (code) => {
    console.error(`[${label}] exited ${code}`);
    shutdown(1);
  });
  children.push(child);
  return child;
}

let exiting = false;
function shutdown(code) {
  if (exiting) return;
  exiting = true;
  for (const child of children) if (!child.killed) child.kill("SIGTERM");
  process.exit(code);
}
process.on("SIGINT", () => shutdown(130));
process.on("SIGTERM", () => shutdown(143));

start(process.execPath, [nextBin, "start", "-p", "3000"], "next");
if (process.argv.includes("--with-worker")) {
  start(
    process.execPath,
    ["--import", "tsx", join(root, "scripts", "worker.ts")],
    "worker",
  );
}

// Readiness probe.
const deadline = Date.now() + 60000;
for (;;) {
  try {
    const response = await fetch("http://localhost:3000/login");
    if (response.ok) break;
  } catch {}
  if (Date.now() > deadline) fail("demo server on :3000 did not come up.");
  await new Promise((r) => setTimeout(r, 1000));
}
console.log("demo server up on http://localhost:3000");
