import { describe, expect, it } from "vitest";
import { fileDisposition, parseFileRange } from "../lib/gridfs-file";

describe("original file ranges", () => {
  it.each([
    ["bytes=0-0", 0, 0],
    ["bytes=8-", 8, 9],
    ["bytes=-3", 7, 9],
    ["bytes=-100", 0, 9],
    ["bytes=8-9999999999999999999999", 8, 9],
  ])("resolves %s against file length", (header, start, end) => {
    expect(parseFileRange(header, 10)).toEqual({ start, end });
  });

  it.each(["bytes=-0", "bytes=-", "bytes=0-1,3-4", "bytes=5-3", "bytes=10-", "pages=0-1", "bytes=9999999999999999999999-"])(
    "rejects invalid, unsupported, or unsatisfiable range %s", (header) => {
      expect(parseFileRange(header, 10)).toBeNull();
    },
  );
});

describe("original file disposition", () => {
  it("provides an ASCII fallback and a correctly encoded Bengali filename with spaces", () => {
    const name = "বাংলা report.pdf";
    const header = fileDisposition(name, "pdf", false);
    expect(header).toMatch(/^attachment; filename="[\x20-\x7e]+";/);
    expect(decodeURIComponent(header.split("UTF-8''")[1])).toBe(name);
  });

  it("prevents header injection and keeps the actual MIME extension", () => {
    const header = fileDisposition('../bad\r\n" name.html', "jpg", true);
    expect(header).toMatch(/^inline; filename="[^"\r\n/]+\.jpg";/);
    expect(header).not.toContain(".html");
  });
});
