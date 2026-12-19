import { fileTypeFromBuffer } from "file-type";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { AppError } from "./security";
import {
  MAX_PROFILE_PICTURE_BYTES,
  MAX_PROFILE_PICTURE_OUTPUT_BYTES,
  MAX_PROFILE_PICTURE_PIXELS,
  PROFILE_PICTURE_SIZE,
} from "./profile-picture-constants";

export {
  MAX_PROFILE_PICTURE_BYTES,
  MAX_PROFILE_PICTURE_OUTPUT_BYTES,
  MAX_PROFILE_PICTURE_PIXELS,
  PROFILE_PICTURE_SIZE,
} from "./profile-picture-constants";

const allowedTypes = new Map([
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);

function dimensions(bytes: Buffer, mime: string) {
  if (mime === "image/png") {
    if (bytes.length < 24) return null;
    return {
      width: bytes.readUInt32BE(16),
      height: bytes.readUInt32BE(20),
    };
  }
  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === undefined || marker === 0xda || marker === 0xd9) break;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7))
        continue;
      if (offset + 2 > bytes.length) return null;
      const segmentLength = bytes.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;
      if (
        [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)
      ) {
        if (segmentLength < 7) return null;
        return {
          height: bytes.readUInt16BE(offset + 3),
          width: bytes.readUInt16BE(offset + 5),
        };
      }
      offset += segmentLength;
    }
    return null;
  }
  if (mime === "image/webp") {
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const type = bytes.toString("ascii", offset, offset + 4);
      const size = bytes.readUInt32LE(offset + 4);
      const start = offset + 8;
      if (start + size > bytes.length) return null;
      if (type === "VP8X" && size >= 10)
        return {
          width: 1 + bytes.readUIntLE(start + 4, 3),
          height: 1 + bytes.readUIntLE(start + 7, 3),
        };
      if (type === "VP8L" && size >= 5 && bytes[start] === 0x2f) {
        const b1 = bytes[start + 1];
        const b2 = bytes[start + 2];
        const b3 = bytes[start + 3];
        const b4 = bytes[start + 4];
        return {
          width: 1 + (b1 | ((b2 & 0x3f) << 8)),
          height: 1 + ((b2 >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10)),
        };
      }
      if (
        type === "VP8 " &&
        size >= 10 &&
        bytes[start + 3] === 0x9d &&
        bytes[start + 4] === 0x01 &&
        bytes[start + 5] === 0x2a
      )
        return {
          width: bytes.readUInt16LE(start + 6) & 0x3fff,
          height: bytes.readUInt16LE(start + 8) & 0x3fff,
        };
      offset = start + size + (size % 2);
    }
  }
  return null;
}

function completeImage(bytes: Buffer, mime: string) {
  if (mime === "image/png")
    return bytes.subarray(Math.max(0, bytes.length - 64)).includes(
      Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]),
    );
  if (mime === "image/jpeg")
    return bytes.length >= 4 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  return (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP" &&
    bytes.readUInt32LE(4) === bytes.length - 8
  );
}

export async function normalizeProfilePicture(
  bytes: Buffer,
  declaredMime: string,
  filename: string,
) {
  if (bytes.length === 0) throw new AppError(400, "Choose an image to upload.");
  if (bytes.length > MAX_PROFILE_PICTURE_BYTES)
    throw new AppError(413, "Profile pictures must be 5 MB or smaller.");

  const detected = await fileTypeFromBuffer(bytes);
  const extension = filename.slice(filename.lastIndexOf(".")).toLowerCase();
  if (
    !detected ||
    !allowedTypes.has(extension) ||
    allowedTypes.get(extension) !== detected.mime ||
    declaredMime !== detected.mime
  )
    throw new AppError(415, "Choose a JPG, PNG, or WebP image with a matching file type.");
  if (!completeImage(bytes, detected.mime))
    throw new AppError(400, "This image is damaged or could not be decoded.");

  const size = dimensions(bytes, detected.mime);
  if (
    !size ||
    !Number.isSafeInteger(size.width) ||
    !Number.isSafeInteger(size.height) ||
    size.width < 1 ||
    size.height < 1 ||
    size.width * size.height > MAX_PROFILE_PICTURE_PIXELS
  )
    throw new AppError(413, "This image has unsupported or excessively large dimensions.");

  let image;
  try {
    image = await loadImage(bytes);
  } catch {
    throw new AppError(400, "This image is damaged or could not be decoded.");
  }
  const dimensionsMatch =
    (image.width === size.width && image.height === size.height) ||
    (image.width === size.height && image.height === size.width);
  if (
    !dimensionsMatch ||
    image.width < 1 ||
    image.height < 1
  )
    throw new AppError(400, "This image is damaged or could not be decoded.");

  const canvas = createCanvas(PROFILE_PICTURE_SIZE, PROFILE_PICTURE_SIZE);
  const context = canvas.getContext("2d");
  const cropSize = Math.min(image.width, image.height);
  context.drawImage(
    image,
    (image.width - cropSize) / 2,
    (image.height - cropSize) / 2,
    cropSize,
    cropSize,
    0,
    0,
    PROFILE_PICTURE_SIZE,
    PROFILE_PICTURE_SIZE,
  );
  const normalized = canvas.toBuffer("image/jpeg", 86);
  if (normalized.length > MAX_PROFILE_PICTURE_OUTPUT_BYTES)
    throw new AppError(422, "This image could not be compressed to a safe size.");
  return normalized;
}
