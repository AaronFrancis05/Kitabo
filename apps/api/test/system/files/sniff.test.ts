// B20 step 3 · SEC-32: type by magic bytes, limits, image size from the header.
import { describe, expect, it } from "vitest";
import { checkUpload, checkVoiceNote, imageSize, LIMITS, opusDurationMs, sniffType } from "../../../src/system/files/sniff.ts";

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

// B22 step 6 · voice notes. Files are built page by page; CRCs are left at zero because nothing here reads them.
describe("checkVoiceNote (OGG/Opus, two minutes)", () => {
  const PRE_SKIP = 312;
  const le = (n: bigint, size: number): number[] => Array.from({ length: size }, (_, i) => Number((n >> BigInt(8 * i)) & 255n));
  /** One page. `lacing` defaults to one whole packet per entry of `packets`. */
  const page = (granule: bigint, packets: number[][], opts: { serial?: number; lacing?: number[] } = {}): number[] => {
    const lacing = opts.lacing ?? packets.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]);
    return [...bytes("OggS", [0, 0]), ...le(granule, 8), ...le(BigInt(opts.serial ?? 7), 4), ...le(0n, 8), lacing.length, ...lacing, ...packets.flat()];
  };
  const HEAD = [...bytes("OpusHead", [1, 1], le(BigInt(PRE_SKIP), 2), le(16_000n, 4), [0, 0, 0])];
  const TAGS = [...bytes("OpusTags", Array<number>(8).fill(0))];
  /** 20 ms SILK wideband, one frame: what WhatsApp-like speech uses. */
  const PACKET = [9 << 3, 1, 2];
  /** `ms` of 20 ms packets, 50 to a page; `granuleMs` is what the file claims. */
  const note = (ms: number, opts: { granuleMs?: number; packet?: number[] } = {}): Uint8Array => {
    const pages = [page(0n, [HEAD]), page(0n, [TAGS])];
    const total = Math.ceil((ms * 48 + PRE_SKIP) / 960);
    for (let done = 0; done < total; done += 50) {
      const n = Math.min(50, total - done);
      const last = done + n === total;
      const claimed = last ? (opts.granuleMs ?? ms) * 48 + PRE_SKIP : 0;
      pages.push(page(BigInt(claimed), Array<number[]>(n).fill(opts.packet ?? PACKET)));
    }
    return Uint8Array.from(pages.flat());
  };

  it("accepts 119 s and refuses 121 s", () => {
    const ok = checkVoiceNote(note(119_000));
    // Packets come in whole 20 ms steps, so the longer of the two readings may round up by one.
    expect(ok.ok && ok.durationMs).toBeGreaterThanOrEqual(119_000);
    expect(ok.ok && ok.durationMs).toBeLessThan(119_020);
    expect(checkVoiceNote(note(121_000))).toEqual({ ok: false, reason: "voice_too_long" });
  });

  it("a file that claims 1 s but holds 121 s is too long: the claim can't cheat the limit or the price", () => {
    expect(checkVoiceNote(note(121_000, { granuleMs: 1_000 }))).toEqual({ ok: false, reason: "voice_too_long" });
  });
  it("and a claim longer than the packets is believed", () => {
    expect(checkVoiceNote(note(1_000, { granuleMs: 121_000 }))).toEqual({ ok: false, reason: "voice_too_long" });
  });

  it.each([
    ["two 20 ms frames", [(9 << 3) | 1, 0], 40],
    ["six 20 ms frames", [(9 << 3) | 3, 6], 120],
    ["one 60 ms frame", [11 << 3, 0], 60],
    ["one 10 ms hybrid frame", [12 << 3, 0], 10],
    ["one 2.5 ms CELT frame", [16 << 3, 0], 2.5],
  ])("counts a packet of %s", (_name, packet, ms) => {
    // 50 packets on one page, with no claimed position
    const b = Uint8Array.from([page(0n, [HEAD]), page(0n, [TAGS]), page(0n, Array<number[]>(50).fill(packet))].flat());
    expect(opusDurationMs(b)).toBe(Math.ceil((50 * ms * 48 - PRE_SKIP) / 48));
  });

  it("counts a packet that runs over two pages once", () => {
    const start = [9 << 3, ...Array<number>(254).fill(0)];
    const filler = Array<number[]>(9).fill(PACKET);
    const b = Uint8Array.from([
      page(0n, [HEAD]), page(0n, [TAGS]),
      page(0n, [...filler, start], { lacing: [...filler.map((p) => p.length), 255] }),
      page(0n, [[1, 2, 3]], { lacing: [3] }),
    ].flat());
    expect(opusDurationMs(b)).toBe(Math.ceil((10 * 960 - PRE_SKIP) / 48));
  });

  it("refuses a truncated file, wherever it is cut", () => {
    const whole = note(2_700);
    const lastPage = Buffer.from(whole).lastIndexOf("OggS");
    // inside the last page's sound, its lacing table and its header; then inside the first page
    for (const at of [whole.length - 1, lastPage + 80, lastPage + 40, lastPage + 20, 30, 10]) {
      expect(at).toBeLessThan(whole.length);
      expect(checkVoiceNote(whole.subarray(0, at)), `cut at ${at}`).toEqual({ ok: false, reason: "not_voice_note" });
    }
  });

  it.each([
    ["Vorbis in OGG", [page(0n, [[...bytes([1], "vorbis", Array<number>(22).fill(0))]]), page(480_000n, [PACKET, PACKET, PACKET])]],
    ["a second stream joined on", [page(0n, [HEAD]), page(0n, [TAGS]), page(48_000n, [PACKET]), page(0n, [HEAD], { serial: 8 })]],
    ["headers with no sound", [page(0n, [HEAD]), page(0n, [TAGS])]],
    ["junk after the last page", [...[page(0n, [HEAD]), page(0n, [TAGS]), page(48_000n, [PACKET])], [1, 2, 3]]],
  ])("refuses %s", (_name, pages) => {
    expect(checkVoiceNote(Uint8Array.from(pages.flat()))).toEqual({ ok: false, reason: "not_voice_note" });
  });

  it.each([["MP3", bytes("ID3", [4, 0])], ["M4A", bytes([0, 0, 0, 0x20], "ftypM4A ")], ["AMR", bytes("#!AMR\n", [0])], ["nothing", new Uint8Array(0)]])(
    "refuses %s", (_name, b) => expect(checkVoiceNote(b)).toEqual({ ok: false, reason: "not_voice_note" }));
});
