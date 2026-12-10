import { readFileSync, writeFileSync } from "node:fs";
import { generateVapidKeys } from "../lib/web-push";

const path = ".env.local";
let content: string;

try {
  content = readFileSync(path, "utf8");
} catch {
  throw new Error("Create .env.local from .env.example before generating VAPID keys.");
}

const lines = content.split(/\r?\n/);
const publicKeyLine = lines.find((line) => line.startsWith("WEB_PUSH_VAPID_PUBLIC_KEY="));
const privateKeyLine = lines.find((line) => line.startsWith("WEB_PUSH_VAPID_PRIVATE_KEY="));
const publicKey = publicKeyLine?.slice("WEB_PUSH_VAPID_PUBLIC_KEY=".length).trim();
const privateKey = privateKeyLine?.slice("WEB_PUSH_VAPID_PRIVATE_KEY=".length).trim();

if (publicKey && privateKey) {
  console.log("VAPID keys already exist in .env.local; they were not changed.");
  process.exit(0);
}

if (publicKey || privateKey) throw new Error("Both VAPID keys must be present together. Restore the matching key pair first.");

const keys = generateVapidKeys();
const values = {
  WEB_PUSH_VAPID_PUBLIC_KEY: keys.publicKey,
  WEB_PUSH_VAPID_PRIVATE_KEY: keys.privateKey,
};

for (const [name, value] of Object.entries(values)) {
  const index = lines.findIndex((line) => line.startsWith(`${name}=`));
  if (index >= 0) lines[index] = `${name}=${value}`;
  else lines.push(`${name}=${value}`);
}

const endOfLine = content.includes("\r\n") ? "\r\n" : "\n";
writeFileSync(path, `${lines.filter((line, index) => line || index < lines.length - 1).join(endOfLine)}${endOfLine}`, { mode: 0o600 });
console.log("Generated VAPID keys in .env.local. Configure WEB_PUSH_SUBJECT with a real operational contact.");
