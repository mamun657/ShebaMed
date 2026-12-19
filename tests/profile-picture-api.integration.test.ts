import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { createCanvas } from "@napi-rs/canvas";

const { cookieJar } = vi.hoisted(() => ({
  cookieJar: new Map<string, { value: string; options: Record<string, unknown> }>(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => cookieJar.get(name),
    set: (name: string, value: string, options: Record<string, unknown>) =>
      cookieJar.set(name, { value, options }),
  }),
}));

import { GET, POST, DELETE } from "../app/api/[...path]/route";
import { createSession, register, SESSION_COOKIE_NAME } from "../lib/auth";
import { db, setup, connection } from "../lib/db";
import { MAX_PROFILE_PICTURE_BYTES } from "../lib/profile-picture-constants";

const enabled = !!process.env.TEST_MONGODB_URI;

function pngPhoto() {
  const canvas = createCanvas(120, 80);
  const context = canvas.getContext("2d");
  context.fillStyle = "#e87a1e";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return new Uint8Array(canvas.toBuffer("image/png"));
}

async function request(
  method: string,
  userFile?: File,
  query = "",
) {
  const headers = new Headers();
  if (method !== "GET") headers.set("origin", "http://localhost:3000");
  const body = userFile ? new FormData() : undefined;
  if (body && userFile) body.set("file", userFile);
  const req = new NextRequest(
    "http://localhost:3000/api/profile/photo" + query,
    { method, headers, body },
  );
  const context = { params: Promise.resolve({ path: ["profile", "photo"] }) };
  if (method === "GET") return GET(req, context);
  if (method === "POST") return POST(req, context);
  return DELETE(req, context);
}

describe.skipIf(!enabled)("profile picture API and private GridFS storage", () => {
  let firstUserId = "";
  let firstToken = "";
  let secondToken = "";
  const password = "SyntheticProfilePicturePass!";
  let initialized = false;

  beforeAll(async () => {
    if (!enabled) return;
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
    process.env.MONGODB_DB_NAME = "smp_" + new ObjectId().toHexString();
    process.env.AUTH_SECRET = new ObjectId().toHexString() + new ObjectId().toHexString();
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    await setup();
    initialized = true;
    const phone = "017" + String(Date.now()).slice(-8);
    const first = await register({
      name: "Synthetic Photo Owner",
      phone,
      password,
      confirmPassword: password,
      role: "PATIENT",
      consent: true,
    });
    firstUserId = first.id;
    await createSession(firstUserId, false);
    firstToken = cookieJar.get(SESSION_COOKIE_NAME)!.value;

    const second = await register({
      name: "Synthetic Other Patient",
      phone: "018" + String(Date.now()).slice(-8),
      password,
      confirmPassword: password,
      role: "PATIENT",
      consent: true,
    });
    cookieJar.delete(SESSION_COOKIE_NAME);
    await createSession(second.id, false);
    secondToken = cookieJar.get(SESSION_COOKIE_NAME)!.value;
  });

  afterAll(async () => {
    cookieJar.clear();
    if (initialized) {
      await (await db()).dropDatabase();
      await connection().close();
    }
  });

  it("limits access to the signed-in owner and cleans up replaced and removed photos", async () => {
    cookieJar.delete(SESSION_COOKIE_NAME);
    expect((await request("GET")).status).toBe(401);

    cookieJar.set(SESSION_COOKIE_NAME, { value: firstToken, options: {} });
    const png = pngPhoto();
    const firstUpload = await request(
      "POST",
      new File([png], "avatar.png", { type: "image/png" }),
    );
    expect(firstUpload.status).toBe(201);
    const firstDoc = await (await db()).collection("users").findOne({
      _id: new ObjectId(firstUserId),
    });
    const oldFileId = firstDoc?.profilePicture?.fileId;
    expect(oldFileId).toBeInstanceOf(ObjectId);
    if (!(oldFileId instanceof ObjectId)) throw new Error("Uploaded file reference is missing.");

    cookieJar.set(SESSION_COOKIE_NAME, { value: secondToken, options: {} });
    expect((await request("GET", undefined, "?userId=" + firstUserId)).status).toBe(404);
    const secondDelete = await request("DELETE", undefined, "?userId=" + firstUserId);
    expect(secondDelete.status).toBe(200);
    expect((await secondDelete.json()).removed).toBe(false);

    cookieJar.set(SESSION_COOKIE_NAME, { value: firstToken, options: {} });
    const replacement = await request(
      "POST",
      new File([png], "avatar.png", { type: "image/png" }),
    );
    expect(replacement.status).toBe(201);
    expect(
      await (await db()).collection("medical_files.files").findOne({ _id: oldFileId }),
    ).toBeNull();
    const imageResponse = await request("GET");
    expect(imageResponse.status).toBe(200);
    expect(imageResponse.headers.get("content-type")).toBe("image/jpeg");
    expect(imageResponse.headers.get("cache-control")).toBe("private, no-store");

    const tooLarge = await request(
      "POST",
      new File([new Uint8Array(MAX_PROFILE_PICTURE_BYTES + 1)], "large.png", {
        type: "image/png",
      }),
    );
    expect(tooLarge.status).toBe(413);
    const fake = await request(
      "POST",
      new File(["not an image"], "fake.png", { type: "image/png" }),
    );
    expect(fake.status).toBe(415);

    const removal = await request("DELETE");
    expect(removal.status).toBe(200);
    const afterRemoval = await (await db()).collection("users").findOne({
      _id: new ObjectId(firstUserId),
    });
    expect(afterRemoval?.profilePicture).toBeUndefined();
    expect((await request("GET")).status).toBe(404);
  });
});
