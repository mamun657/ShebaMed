export function deskewAngle(grey: Uint8ClampedArray, width: number, height: number) {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 520));
  const points: [number, number][] = [];
  const marginX = Math.round(width * 0.055);
  const marginY = Math.round(height * 0.055);
  for (let y = marginY; y < height - marginY; y += step)
    for (let x = marginX; x < width - marginX; x += step)
      if (grey[y * width + x] < 115) points.push([x - width / 2, y - height / 2]);
  const density = points.length * step * step / (width * height);
  if (points.length < 60 || density > 0.25) return 0;
  const center = Math.ceil(Math.hypot(width, height) / 2 / step);
  const rows = new Uint32Array(2 * center + 2);
  function score(degrees: number) {
    const sin = Math.sin(degrees * Math.PI / 180);
    const cos = Math.cos(degrees * Math.PI / 180);
    rows.fill(0);
    for (const [x, y] of points) rows[center + Math.round((y * cos + x * sin) / step)]++;
    return rows.reduce((energy, count) => energy + count * count, 0);
  }
  const level = score(0);
  let best = level, angle = 0;
  for (let degrees = -15; degrees <= 15; degrees++) {
    if (!degrees) continue;
    const value = score(degrees);
    if (value > best) { best = value; angle = degrees; }
  }
  return Math.abs(angle) >= 2 && best > level * 1.16 ? angle : 0;
}

/** Header-only image size probe; null when the header cannot be parsed. */
export function imageDimensions(
  bytes: Buffer,
  mime: string,
): { width: number; height: number } | null {
  if (mime === "image/png") {
    if (
      bytes.length < 24 ||
      bytes.readUInt32BE(0) !== 0x89504e47 ||
      bytes.toString("ascii", 12, 16) !== "IHDR"
    )
      return null;
    const width = bytes.readUInt32BE(16),
      height = bytes.readUInt32BE(20);
    return width && height ? { width, height } : null;
  }
  if (mime === "image/jpeg") {
    if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null;
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (marker === 0xd9) return null;
      const length = bytes.readUInt16BE(offset + 2);
      if (length < 2) return null;
      if (
        marker >= 0xc0 && marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker)
      )
        return {
          width: bytes.readUInt16BE(offset + 7),
          height: bytes.readUInt16BE(offset + 5),
        };
      offset += 2 + length;
    }
    return null;
  }
  if (mime === "image/webp") {
    if (
      bytes.length < 30 ||
      bytes.toString("ascii", 0, 4) !== "RIFF" ||
      bytes.toString("ascii", 8, 12) !== "WEBP"
    )
      return null;
    const chunk = bytes.toString("ascii", 12, 16);
    if (chunk === "VP8 ") {
      if (bytes.length < 30 || bytes.readUInt16BE(21) !== 0x9d01) return null;
      return {
        width: bytes.readUInt16LE(26) & 0x3fff,
        height: bytes.readUInt16LE(28) & 0x3fff,
      };
    }
    if (chunk === "VP8L") {
      if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
      return {
        width: 1 + (((bytes[22] & 0x3f) << 8) | bytes[21]),
        height:
          1 +
          (((bytes[24] & 0xf) << 10) | (bytes[23] << 2) | ((bytes[22] & 0xc0) >> 6)),
      };
    }
    if (chunk === "VP8X")
      return {
        width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
        height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
      };
    return null;
  }
  return null;
}

/**
 * Whitens pixels that belong to long straight dark runs — ruled table borders
 * and form lines Tesseract would otherwise treat as characters. Both run
 * directions are detected on the untouched buffer before anything is erased.
 */
export function removeRuledLines(
  grey: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const mask = new Uint8Array(width * height);
  const dark = (x: number, y: number) => grey[y * width + x] < 128;
  // Only thin strokes are ruled lines; anything thicker is content (a dark
  // table cell or the shadowed edge of a photographed page) and stays.
  const horizontal = Math.max(40, Math.round(0.12 * width));
  const thin = Math.max(6, Math.round(0.006 * height));
  for (let y = 0; y < height; y++) {
    let run = 0;
    for (let x = 0; x <= width; x++) {
      const isDark = x < width && dark(x, y);
      if (isDark) run++;
      else {
        if (run >= horizontal)
          for (let i = x - run; i < x; i++) {
            let extent = 1;
            for (let up = y - 1; up >= 0 && dark(i, up); up--) {
              extent++;
              if (extent > thin) break;
            }
            for (let down = y + 1; extent <= thin && down < height && dark(i, down); down++)
              extent++;
            if (extent <= thin) mask[y * width + i] = 1;
          }
        run = 0;
      }
    }
  }
  const vertical = Math.max(40, Math.round(0.12 * height));
  const narrow = Math.max(6, Math.round(0.006 * width));
  for (let x = 0; x < width; x++) {
    let run = 0;
    for (let y = 0; y <= height; y++) {
      const isDark = y < height && dark(x, y);
      if (isDark) run++;
      else {
        if (run >= vertical)
          for (let i = y - run; i < y; i++) {
            let extent = 1;
            for (let left = x - 1; left >= 0 && dark(left, i); left--) {
              extent++;
              if (extent > narrow) break;
            }
            for (let right = x + 1; extent <= narrow && right < width && dark(right, i); right++)
              extent++;
            if (extent <= narrow) mask[i * width + x] = 1;
          }
        run = 0;
      }
    }
  }
  for (let i = 0; i < grey.length; i++) if (mask[i]) grey[i] = 255;
}

/**
 * True when the grey plane carries essentially no ink. Run on the raw grey
 * buffer before any contrast stretch, which would amplify blank-page noise.
 */
export function isBlankPage(grey: Uint8ClampedArray) {
  let dark = 0;
  for (const value of grey) if (value < 128) dark++;
  return dark < Math.max(150, 0.0001 * grey.length);
}

export function sharpenForOcr(grey: Uint8ClampedArray, width: number, height: number) {
  const output = grey.slice();
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const average = (grey[i - 1] + grey[i + 1] + grey[i - width] + grey[i + width]) / 4;
      const contrast = grey[i] - average;
      output[i] = Math.abs(contrast) <= 14
        ? (grey[i] + average) / 2
        : grey[i] + 0.25 * contrast;
    }
  return output;
}
