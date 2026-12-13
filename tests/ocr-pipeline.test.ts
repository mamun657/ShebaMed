import { describe, it, expect, afterEach } from "vitest";
import { createCanvas } from "@napi-rs/canvas";
import {
  imageDimensions,
  isBlankPage,
  removeRuledLines,
} from "../lib/ocr-image";
import { validateFile, buildAiInput } from "../lib/processing";
import {
  fieldConfidence,
  groundPrescription,
  parseTiming,
} from "../lib/prescription";
import { dateGrounded, findReportDate } from "../lib/medical";

describe("removeRuledLines", () => {
  it("erases long ruled lines but keeps short strokes", () => {
    const width = 600,
      height = 400;
    const grey = new Uint8ClampedArray(width * height).fill(255);
    for (let x = 0; x < width; x++) grey[100 * width + x] = 0; // 600px row
    for (let y = 0; y < height; y++) grey[y * width + 200] = 0; // 400px column
    for (let x = 500; x < 520; x++) grey[300 * width + x] = 0; // 20px stroke
    removeRuledLines(grey, width, height);
    expect(grey[100 * width + 50]).toBe(255);
    expect(grey[50 * width + 200]).toBe(255);
    expect(grey[300 * width + 510]).toBe(0);
  });
  it("removes a thin 2px line but leaves a solid dark rectangle", () => {
    const width = 640,
      height = 400;
    const grey = new Uint8ClampedArray(width * height).fill(255);
    for (let x = 0; x < 600; x++)
      for (let y = 50; y < 52; y++) grey[y * width + x] = 0;
    for (let y = 150; y < 350; y++)
      for (let x = 20; x < 320; x++) grey[y * width + x] = 0;
    removeRuledLines(grey, width, height);
    expect(grey[50 * width + 300]).toBe(255);
    expect(grey[51 * width + 300]).toBe(255);
    expect(grey[200 * width + 100]).toBe(0);
    expect(grey[150 * width + 30]).toBe(0);
  });
});

describe("isBlankPage", () => {
  it("is true for pure white and white with sparse noise", () => {
    const size = 1190 * 1684;
    const white = new Uint8ClampedArray(size).fill(255);
    expect(isBlankPage(white)).toBe(true);
    const noise = new Uint8ClampedArray(size).fill(255);
    for (let i = 0; i < 50; i++) noise[(i * 7919) % size] = 0;
    expect(isBlankPage(noise)).toBe(true);
  });
  it("is false for an A4 page with a single short line", () => {
    const canvas = createCanvas(1190, 1684);
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 1190, 1684);
    context.fillStyle = "#111";
    context.font = "34px Arial";
    context.fillText("Tab. Napa 500 mg", 60, 200);
    const data = context.getImageData(0, 0, 1190, 1684).data;
    const grey = new Uint8ClampedArray(1190 * 1684);
    for (let i = 0, p = 0; i < data.length; i += 4, p++)
      grey[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    expect(isBlankPage(grey)).toBe(false);
  });
});

describe("imageDimensions", () => {
  const canvas = createCanvas(120, 80);
  canvas.getContext("2d").fillRect(0, 0, 120, 80);
  it("reads PNG, JPEG and WEBP headers", () => {
    expect(imageDimensions(canvas.toBuffer("image/png"), "image/png")).toEqual({
      width: 120,
      height: 80,
    });
    expect(
      imageDimensions(canvas.toBuffer("image/jpeg"), "image/jpeg"),
    ).toEqual({ width: 120, height: 80 });
    expect(
      imageDimensions(canvas.toBuffer("image/webp"), "image/webp"),
    ).toEqual({ width: 120, height: 80 });
  });
  it("returns null for a damaged header", () => {
    const png = canvas.toBuffer("image/png");
    png.writeUInt32BE(0, 16); // zero width inside IHDR
    expect(imageDimensions(png, "image/png")).toBeNull();
    expect(imageDimensions(Buffer.from("not an image"), "image/png")).toBeNull();
  });
});

describe("upload dimension checks", () => {
  afterEach(() => {
    delete process.env.MAX_IMAGE_MEGAPIXELS;
  });
  it("rejects an image over the megapixel limit", async () => {
    process.env.MAX_IMAGE_MEGAPIXELS = "0.005";
    const big = createCanvas(200, 200).toBuffer("image/png"); // 40k pixels > 5k
    await expect(validateFile(big)).rejects.toThrow("dimensions are too large");
  });
  it("rejects an image whose header cannot be read", async () => {
    const png = createCanvas(50, 50).toBuffer("image/png");
    png.writeUInt32BE(0, 16); // zero width inside IHDR
    await expect(validateFile(png)).rejects.toThrow("damaged");
  });
});

describe("month-name report dates", () => {
  for (const [written, expected] of [
    ["03 Nov 2026", "2026-11-03"],
    ["3 November 2026", "2026-11-03"],
    ["03-Nov-2026", "2026-11-03"],
    ["03/Nov/2026", "2026-11-03"],
    ["Nov 3, 2026", "2026-11-03"],
    ["November 03 2026", "2026-11-03"],
    ["03 Sept 2026", "2026-09-03"],
  ]) {
    it(`parses "${written}"`, () => {
      expect(findReportDate(`Date: ${written}`)).toBe(expected);
    });
  }
  it("grounds an AI date only when the text actually shows it", () => {
    const pages = [{ text: "SYNTHETIC CLINIC\nDate: 03 Nov 2026\nRx" }];
    expect(dateGrounded("2026-11-03", pages)).toBe(true);
    expect(dateGrounded("2026-11-04", pages)).toBe(false);
    expect(dateGrounded("2026-10-03", pages)).toBe(false);
    expect(dateGrounded(null, pages)).toBe(false);
    expect(
      dateGrounded("2026-10-12", [{ text: "Date: 12/10/2026" }]),
    ).toBe(true);
  });
});

describe("buildAiInput", () => {
  const pages = [
    {
      page: 1,
      text: "SYNTHETIC CLINIC\nPage 1 of 3\nRx\nDemozol 500 mg 1+0+1 7 days",
      method: "OCR" as const,
      confidence: 90,
    },
    {
      page: 2,
      text: "SYNTHETIC CLINIC\nFakecillin 250 mg 1+1+1 5 days",
      method: "OCR" as const,
      confidence: 90,
    },
    { page: 3, text: "", method: "OCR" as const, confidence: null, blank: true },
    {
      page: 4,
      text: "Repeat repeat\nRepeat repeat",
      method: "OCR" as const,
      confidence: 90,
    },
  ];
  it("drops repeated headers, page markers, blanks and duplicate lines", () => {
    const input = buildAiInput(pages);
    expect(input).toContain("## Page 1");
    expect((input.match(/SYNTHETIC CLINIC/g) ?? []).length).toBe(1);
    expect(input).not.toContain("Page 1 of 3");
    expect(input).not.toContain("## Page 3");
    expect((input.match(/Repeat repeat/g) ?? []).length).toBe(1);
    for (const medicine of ["Demozol 500 mg 1+0+1 7 days", "Fakecillin 250 mg 1+1+1 5 days"])
      expect(input).toContain(medicine);
  });
});

describe("parseTiming", () => {
  it("parses three-part schedules", () => {
    expect(parseTiming("1+0+1")).toEqual({
      morning: "1",
      afternoon: "0",
      night: "1",
    });
    expect(parseTiming("০+০+১")).toEqual({
      morning: "0",
      afternoon: "0",
      night: "1",
    });
    expect(parseTiming(" 1 + 1 + 1 ")).toEqual({
      morning: "1",
      afternoon: "1",
      night: "1",
    });
  });
  it("returns null for OCR garbage and four-part schedules", () => {
    expect(parseTiming("14041")).toBeNull();
    expect(parseTiming("1+1+1+1")).toBeNull();
    expect(parseTiming(null)).toBeNull();
  });
});

describe("fieldConfidence", () => {
  const selectable = { method: "SELECTABLE_TEXT", confidence: null };
  const ocr = { method: "OCR", confidence: 90 };
  it("downgrades implausible readings to LOW", () => {
    expect(fieldConfidence("+141", ocr)).toBe("LOW");
    expect(fieldConfidence("14041", ocr)).toBe("LOW");
    expect(fieldConfidence("+141", ocr, null, "frequency")).toBe("LOW");
  });
  it("trusts selectable text and checks strength units", () => {
    expect(fieldConfidence("500 mg", selectable, null, "strength")).toBe("HIGH");
    expect(fieldConfidence("S00 mg", ocr, null, "strength")).toBe("LOW");
    expect(fieldConfidence("500 mg", ocr)).toBe("HIGH");
    expect(fieldConfidence("500 mg", { ...ocr, confidence: 71 })).toBe(
      "MEDIUM",
    );
    expect(fieldConfidence(null, ocr)).toBeNull();
  });
  it("matches value tokens, not substrings of other words", () => {
    const page = {
      method: "OCR",
      confidence: 90,
      lines: [
        {
          text: "Tab Napa 500 mg x 5 days",
          confidence: 80,
          words: [
            { text: "Tab", confidence: 95 },
            { text: "Napa", confidence: 95 },
            { text: "500", confidence: 92 },
            { text: "mg", confidence: 90 },
            { text: "x", confidence: 40 },
            { text: "5", confidence: 30 },
            { text: "days", confidence: 90 },
          ],
        },
      ],
    };
    expect(fieldConfidence("500 mg", page, [0], "strength")).toBe("HIGH");
    expect(fieldConfidence("5 days", page, [0], "duration")).toBe("LOW");
  });
});

describe("groundPrescription additions", () => {
  it("keeps a NEEDS_REVIEW medicine on a 60-confidence page", () => {
    const page = {
      page: 1,
      method: "IMAGE_OCR",
      confidence: 60,
      text: "Rx\nDemozol 500 mg 1+0+1 7 days",
    };
    const result = groundPrescription(
      {
        medicines: [
          {
            name: "Demozol",
            strength: "500 mg",
            frequency: "1+0+1",
            duration: "7 days",
          },
        ],
      },
      [page],
    );
    expect(result.medicines).toHaveLength(1);
    expect(result.medicines[0].review).toBe("NEEDS_REVIEW");
    expect(result.medicines[0].sourceText).toBe("Demozol 500 mg 1+0+1 7 days");
    expect(result.medicines[0].timing).toEqual({
      morning: "1",
      afternoon: "0",
      night: "1",
    });
  });

  it("needs review when any read field is LOW even on a reliable page", () => {
    const page = {
      page: 1,
      method: "IMAGE_OCR",
      confidence: 91,
      text: "Rx\nDemozol 500 mg\n7 days",
      lines: [
        {
          text: "Rx",
          confidence: 95,
          words: [{ text: "Rx", confidence: 95 }],
        },
        {
          text: "Demozol 500 mg",
          confidence: 90,
          words: [
            { text: "Demozol", confidence: 95 },
            { text: "500", confidence: 92 },
            { text: "mg", confidence: 90 },
          ],
        },
        {
          text: "7 days",
          confidence: 50,
          words: [
            { text: "7", confidence: 30 },
            { text: "days", confidence: 60 },
          ],
        },
      ],
    };
    const result = groundPrescription(
      {
        medicines: [
          { name: "Demozol", strength: "500 mg", duration: "7 days" },
        ],
      },
      [page],
    );
    expect(result.medicines[0].confidence?.name).toBe("HIGH");
    expect(result.medicines[0].confidence?.duration).toBe("LOW");
    expect(result.medicines[0].review).toBe("NEEDS_REVIEW");
  });
});
