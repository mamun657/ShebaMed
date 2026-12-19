import { describe, expect, it } from "vitest";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { fileTypeFromBuffer } from "file-type";
import {
  MAX_PROFILE_PICTURE_BYTES,
  normalizeProfilePicture,
} from "../lib/profile-picture";

function imageBuffer(mime: "image/png" | "image/jpeg" | "image/webp") {
  const canvas = createCanvas(120, 80);
  const context = canvas.getContext("2d");
  context.fillStyle = "#e87a1e";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return mime === "image/png"
    ? canvas.toBuffer("image/png")
    : canvas.toBuffer(mime, 85);
}

function jpegWithSize(targetSize: number) {
  const jpeg = imageBuffer("image/jpeg");
  let remaining = targetSize - jpeg.length;
  const segments: Buffer[] = [];
  while (remaining > 0) {
    let segmentSize = Math.min(remaining, 65_537);
    if (remaining - segmentSize > 0 && remaining - segmentSize < 4)
      segmentSize -= 4 - (remaining - segmentSize);
    const segment = Buffer.alloc(segmentSize);
    segment[0] = 0xff;
    segment[1] = 0xe1;
    segment.writeUInt16BE(segmentSize - 2, 2);
    segments.push(segment);
    remaining -= segmentSize;
  }
  return Buffer.concat([jpeg.subarray(0, 2), ...segments, jpeg.subarray(2)]);
}

describe("profile picture processing", () => {
  it.each([
    ["image/jpeg", "avatar.jpg"],
    ["image/png", "avatar.png"],
    ["image/webp", "avatar.webp"],
  ] as const)("re-encodes valid %s images into a square JPEG", async (mime, filename) => {
    const normalized = await normalizeProfilePicture(imageBuffer(mime), mime, filename);
    expect(await fileTypeFromBuffer(normalized)).toMatchObject({ mime: "image/jpeg" });
    const image = await loadImage(normalized);
    expect(image.width).toBe(512);
    expect(image.height).toBe(512);
  });

  it("accepts an image exactly at the 5 MB limit", async () => {
    const bytes = jpegWithSize(MAX_PROFILE_PICTURE_BYTES);
    expect(bytes.length).toBe(MAX_PROFILE_PICTURE_BYTES);
    await expect(normalizeProfilePicture(bytes, "image/jpeg", "avatar.jpg")).resolves.toBeInstanceOf(Buffer);
  });

  it("rejects images larger than 5 MB before decoding", async () => {
    const bytes = jpegWithSize(MAX_PROFILE_PICTURE_BYTES + 1);
    await expect(normalizeProfilePicture(bytes, "image/jpeg", "avatar.jpg"))
      .rejects.toMatchObject({ status: 413 });
  });

  it("rejects fake images and mismatched MIME or extension", async () => {
    await expect(normalizeProfilePicture(Buffer.from("not an image"), "image/png", "avatar.png"))
      .rejects.toMatchObject({ status: 415 });
    await expect(normalizeProfilePicture(imageBuffer("image/png"), "image/jpeg", "avatar.png"))
      .rejects.toMatchObject({ status: 415 });
    await expect(normalizeProfilePicture(imageBuffer("image/png"), "image/png", "avatar.jpg"))
      .rejects.toMatchObject({ status: 415 });
  });

  it("rejects a truncated image", async () => {
    const bytes = imageBuffer("image/png");
    await expect(
      normalizeProfilePicture(bytes.subarray(0, bytes.length - 8), "image/png", "avatar.png"),
    ).rejects.toMatchObject({ status: 400 });
  });
});
