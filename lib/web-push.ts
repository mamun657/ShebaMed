import { createECDH, createPrivateKey, createCipheriv, hkdfSync, randomBytes, sign } from "node:crypto";

export interface WebPushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

const allowedPushHosts = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^[a-z0-9.-]+\.notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9.-]+\.push\.apple\.com$/,
];

export function isAllowedPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && allowedPushHosts.some((pattern) => pattern.test(url.hostname));
  } catch {
    return false;
  }
}

export const base64UrlEncode = (value: Buffer | Uint8Array) => Buffer.from(value).toString("base64url");
export const base64UrlDecode = (value: string) => Buffer.from(value.replace(/=+$/, ""), "base64url");

export function vapidConfig(env: Record<string, string | undefined> = process.env): VapidConfig | null {
  const publicKey = env.WEB_PUSH_VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.WEB_PUSH_VAPID_PRIVATE_KEY?.trim();
  const subject = env.WEB_PUSH_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  if (!/^(mailto:|https:\/\/)/.test(subject)) return null;
  try {
    const publicBytes = base64UrlDecode(publicKey);
    const privateBytes = base64UrlDecode(privateKey);
    if (publicBytes.length !== 65 || publicBytes[0] !== 4 || privateBytes.length !== 32) return null;
    const derived = createECDH("prime256v1");
    derived.setPrivateKey(privateBytes);
    if (!derived.getPublicKey().equals(publicBytes)) return null;
  } catch {
    return null;
  }
  return { publicKey, privateKey, subject };
}

export function generateVapidKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: base64UrlEncode(ecdh.getPublicKey()),
    privateKey: base64UrlEncode(ecdh.getPrivateKey()),
  };
}

export function vapidAuthorization(endpoint: string, config: VapidConfig, now = Date.now()) {
  const publicKey = base64UrlDecode(config.publicKey);
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: config.privateKey.replace(/=+$/, ""),
      x: base64UrlEncode(publicKey.subarray(1, 33)),
      y: base64UrlEncode(publicKey.subarray(33, 65)),
    },
    format: "jwk",
  });
  const header = base64UrlEncode(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64UrlEncode(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + 12 * 60 * 60,
        sub: config.subject,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${base64UrlEncode(signature)}, k=${config.publicKey.replace(/=+$/, "")}`;
}

export function encryptPayload(
  target: WebPushTarget,
  payload: string,
  options: { salt?: Buffer; serverKeys?: ReturnType<typeof createECDH> } = {},
) {
  const userPublic = base64UrlDecode(target.keys.p256dh);
  const authSecret = base64UrlDecode(target.keys.auth);
  if (userPublic.length !== 65 || authSecret.length !== 16) throw new Error("Invalid subscription keys");
  const server = options.serverKeys ?? createECDH("prime256v1");
  if (!options.serverKeys) server.generateKeys();
  const serverPublic = server.getPublicKey();
  const shared = server.computeSecret(userPublic);
  const salt = options.salt ?? randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), userPublic, serverPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const plaintext = Buffer.concat([Buffer.from(payload, "utf8"), Buffer.from([2])]);
  if (plaintext.length > 3900) throw new Error("Push payload too large");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([serverPublic.length]), serverPublic, ciphertext]);
}

export type PushResult = { ok: true; status: number } | { ok: false; status: number; expired: boolean };

export async function sendWebPush(
  target: WebPushTarget,
  payload: string,
  config: VapidConfig,
  fetcher: typeof fetch = fetch,
): Promise<PushResult> {
  if (!isAllowedPushEndpoint(target.endpoint)) return { ok: false, status: 0, expired: true };
  const body = encryptPayload(target, payload);
  const response = await fetcher(target.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidAuthorization(target.endpoint, config),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "3600",
      Urgency: "high",
    },
    body: new Uint8Array(body),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (response.ok) return { ok: true, status: response.status };
  return { ok: false, status: response.status, expired: response.status === 404 || response.status === 410 };
}
