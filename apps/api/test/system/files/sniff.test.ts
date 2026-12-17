// B20 step 3 · SEC-32: type by magic bytes, limits, image size from the header.
import { describe, expect, it } from "vitest";
import { checkUpload, imageSize, LIMITS, sniffType } from "../../../src/system/files/sniff.ts";

const bytes = (...parts: (number[] | string)[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const be32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number): number[] => [(n >>> 8) & 255, n & 255];
const le24 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];

const png = (w: number, h: number): Uint8Array =>
  bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), "IHDR", be32(w), be32(h), [8, 6, 0, 0, 0]);
/** SOI, an APP0 segment to skip, then SOF0 with the size. */
const jpeg = (w: number, h: number): Uint8Array =>
  bytes([0xff, 0xd8], [0xff, 0xe0], be16(6), "JFIF", [0xff, 0xc0], be16(11), [8], be16(h), be16(w), [3, 1, 0x22, 0], [0xff, 0xd9]);
const webpVp8x = (w: number, h: number): Uint8Array =>
  bytes("RIFF", [0, 0, 0, 0], "WEBP", "VP8X", [10, 0, 0, 0], [0, 0, 0, 0], le24(w - 1), le24(h - 1));
const pdf = (size: number): Uint8Array => {
  const b = new Uint8Array(size);
  b.set(bytes("%PDF-1.7\n"));
  return b;
};

describe("sniffType", () => {
  it.each([
    ["pdf", pdf(64), "application/pdf"],
    ["jpeg", jpeg(10, 10), "image/jpeg"],
    ["png", png(10, 10), "image/png"],
    ["webp", webpVp8x(10, 10), "image/webp"],
    ["ogg", bytes("OggS", [0, 2]), "audio/ogg"],
    ["amr", bytes("#!AMR\n", [0]), "audio/amr"],
    ["m4a", bytes([0, 0, 0, 0x20], "ftypM4A "), "audio/mp4"],
    ["mp3 (ID3)", bytes("ID3", [4, 0]), "audio/mpeg"],
    ["mp3 (frame)", bytes([0xff, 0xfb, 0x90]), "audio/mpeg"],
    ["aac (ADTS)", bytes([0xff, 0xf1, 0x50]), "audio/aac"],
  ])("knows %s by its bytes", (_n, b, mime) => {
    expect(sniffType(b)?.mime).toBe(mime);
  });

  it("finds a PDF header after junk within the first 1 KB", () => {
    expect(sniffType(bytes("garbage\r\n", "%PDF-1.4"))?.class).toBe("pdf");
  });

  it("refuses bytes it does not know (wrong magic)", () => {
    expect(sniffType(bytes("hello, not a file"))).toBeNull();
    expect(checkUpload(bytes("<html>photo.jpg</html>"), "image/jpeg")).toEqual({ ok: false, reason: "unknown_type" });
  });
});

describe("imageSize (header only, SEC-32)", () => {
  it("reads PNG, JPEG and WebP sizes", () => {
    expect(imageSize(png(1200, 900), "image/png")).toEqual({ width: 1200, height: 900 });
    expect(imageSize(jpeg(4032, 3024), "image/jpeg")).toEqual({ width: 4032, height: 3024 });
    expect(imageSize(webpVp8x(800, 600), "image/webp")).toEqual({ width: 800, height: 600 });
  });

  it("gives null for a truncated header", () => {
    expect(imageSize(png(10, 10).subarray(0, 18), "image/png")).toBeNull();
    expect(imageSize(bytes([0xff, 0xd8, 0xff, 0xda, 0, 2]), "image/jpeg")).toBeNull();
  });
});

describe("checkUpload (SEC-32)", () => {
  it("accepts a normal receipt photo and reports its size", () => {
    expect(checkUpload(jpeg(3000, 4000), "image/jpeg")).toMatchObject({ ok: true, width: 3000, height: 4000 });
  });

  it("refuses a 41-megapixel header before decoding (decompression bomb)", () => {
    expect(checkUpload(png(8000, 5125), "image/png")).toEqual({ ok: false, reason: "too_many_pixels" });
    expect(checkUpload(png(8000, 5000), "image/png").ok).toBe(true); // exactly 40 MP
  });

  it("refuses an 11 MB PDF and accepts a 10 MB one", () => {
    expect(checkUpload(pdf(11 * 1024 * 1024), "application/pdf")).toEqual({ ok: false, reason: "too_large" });
    expect(checkUpload(pdf(LIMITS.pdfBytes), "application/pdf").ok).toBe(true);
  });

  it("refuses an image over 5 MB", () => {
    const big = new Uint8Array(LIMITS.imageBytes + 1);
    big.set(png(100, 100));
    expect(checkUpload(big, "image/png")).toEqual({ ok: false, reason: "too_large" });
  });

  it("refuses a declared type that disagrees with the bytes", () => {
    expect(checkUpload(pdf(64), "image/jpeg")).toEqual({ ok: false, reason: "type_mismatch" });
    expect(checkUpload(png(10, 10), "application/pdf")).toEqual({ ok: false, reason: "type_mismatch" });
  });

  it("refuses an image whose header has no size", () => {
    expect(checkUpload(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "junk"), "image/png"))
      .toEqual({ ok: false, reason: "bad_image_header" });
  });

  it("accepts a declared type with parameters", () => {
    expect(checkUpload(bytes("OggS", [0, 2]), "audio/ogg; codecs=opus").ok).toBe(true);
  });
});
