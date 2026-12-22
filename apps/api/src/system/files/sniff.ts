// What an uploaded file really is, decided from its bytes (B20 D9, SEC-32). Never from the file
// name or Meta's `mime_type` alone: a declared type that disagrees with the bytes is refused.
// Image sizes come from the header, so a decompression bomb is refused before anything decodes it
// (no `sharp` in B20). Limits are ours, tighter than Meta's (V93): Meta lets documents reach 100 MB.

export type FileClass = "pdf" | "image" | "audio";

export interface Sniffed {
  class: FileClass;
  /** The canonical MIME type for the bytes, stored on the source row. */
  mime: string;
  /** The extension used in the storage path `<business_id>/<uuid>.<ext>` (SEC-30). */
  ext: string;
}

export const LIMITS = {
  pdfBytes: 10 * 1024 * 1024,
  /** Checked when the PDF is read (pdfjs `numPages`, `lazyReadPdf` in books/wiring.ts), not here. */
  pdfPages: 50,
  imageBytes: 5 * 1024 * 1024,
  imagePixels: 40_000_000,
  audioBytes: 16 * 1024 * 1024,
  /** Our policy, not Sunbird's limit (B22 D9): two minutes. */
  voiceMs: 120_000,
  /** A typed or forwarded message stored as a text source (D7). */
  textBytes: 4 * 1024,
} as const;

export type SniffRefusal = "unknown_type" | "type_mismatch" | "too_large" | "too_many_pixels" | "bad_image_header";

export type SniffResult =
  | { ok: true; file: Sniffed; bytes: number; width?: number; height?: number }
  | { ok: false; reason: SniffRefusal };

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0): boolean =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/** The file type from magic bytes, or null when it is none we accept. */
export function sniffType(b: Uint8Array): Sniffed | null {
  // PDF: the header may follow up to 1 KB of junk (PDF 32000-1 §7.5.2 readers tolerate it).
  const head = b.subarray(0, 1024);
  for (let i = 0; i + 5 <= head.length; i++) {
    if (startsWith(head, ascii("%PDF-"), i)) return { class: "pdf", mime: "application/pdf", ext: "pdf" };
  }
  if (startsWith(b, [0xff, 0xd8, 0xff])) return { class: "image", mime: "image/jpeg", ext: "jpg" };
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { class: "image", mime: "image/png", ext: "png" };
  if (startsWith(b, ascii("RIFF")) && startsWith(b, ascii("WEBP"), 8)) return { class: "image", mime: "image/webp", ext: "webp" };
  if (startsWith(b, ascii("OggS"))) return { class: "audio", mime: "audio/ogg", ext: "ogg" };
  if (startsWith(b, ascii("#!AMR\n"))) return { class: "audio", mime: "audio/amr", ext: "amr" };
  if (startsWith(b, ascii("ftyp"), 4)) return { class: "audio", mime: "audio/mp4", ext: "m4a" };
  if (startsWith(b, ascii("ID3"))) return { class: "audio", mime: "audio/mpeg", ext: "mp3" };
  if (b.length >= 2 && b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0) {
    // Frame sync: ADTS AAC has layer bits 00; MPEG audio (MP3) has a non-zero layer.
    return ((b[1] ?? 0) & 0x06) === 0
      ? { class: "audio", mime: "audio/aac", ext: "aac" }
      : { class: "audio", mime: "audio/mpeg", ext: "mp3" };
  }
  return null;
}

const be16 = (b: Uint8Array, i: number): number => ((b[i] ?? 0) << 8) | (b[i + 1] ?? 0);
const be32 = (b: Uint8Array, i: number): number => (be16(b, i) * 65536) + be16(b, i + 2);
const le16 = (b: Uint8Array, i: number): number => (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
const le24 = (b: Uint8Array, i: number): number => le16(b, i) | ((b[i + 2] ?? 0) << 16);

/** Width and height from an image header, or null when the header can't be read. */
export function imageSize(b: Uint8Array, mime: string): { width: number; height: number } | null {
  if (mime === "image/png") {
    if (b.length < 24 || !startsWith(b, ascii("IHDR"), 12)) return null;
    return { width: be32(b, 16), height: be32(b, 20) };
  }
  if (mime === "image/jpeg") {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1] ?? 0;
      if (marker === 0xff) { i += 1; continue; }                 // fill byte
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
      // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: be16(b, i + 7), height: be16(b, i + 5) };
      }
      if (marker === 0xd9 || marker === 0xda) return null;      // end or scan before any frame header
      i += 2 + be16(b, i + 2);
    }
    return null;
  }
  if (mime === "image/webp") {
    if (b.length < 30) return null;
    if (startsWith(b, ascii("VP8X"), 12)) return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
    if (startsWith(b, ascii("VP8L"), 12)) {
      const bits = (b[21] ?? 0) | ((b[22] ?? 0) << 8) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (startsWith(b, ascii("VP8 "), 12)) return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
    return null;
  }
  return null;
}

// ---------------------------------------------------------------- voice notes (B22)

export type VoiceNoteCheck =
  | { ok: true; durationMs: number }
  | { ok: false; reason: "not_voice_note" | "voice_too_long" };

/** Opus counts time in samples at 48 kHz, whatever the recording's own rate (RFC 7845 §4). */
const OPUS_PER_MS = 48;
const NO_GRANULE = 0xffff_ffff_ffff_ffffn;

/** Samples in one Opus packet, from its first byte and, for code 3, its second (RFC 6716 §3.1–3.2). */
function opusPacketSamples(toc: number, second: number): number {
  const config = toc >>> 3;
  const frame =
    config < 12 ? [480, 960, 1920, 2880][config & 3]!
    : config < 16 ? [480, 960][config & 1]!
    : [120, 240, 480, 960][config & 3]!;
  const code = toc & 3;
  return frame * (code === 0 ? 1 : code === 3 ? second & 0x3f : 2);
}

/**
 * Length of an OGG/Opus file in ms, or null when it isn't one whole, single Opus stream. The length
 * decides the limit and what the call is charged (invariant 15), and the file is untrusted, so two
 * readings are taken and the longer one wins: the last page's position, and the packets' own durations.
 */
export function opusDurationMs(b: Uint8Array): number | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 0;
  let pages = 0;
  let packets = 0;
  let samples = 0;
  let serial = 0;
  let preSkip = 0;
  let granule = 0n;
  let continued = false; // the last packet runs on into the next page
  while (at < b.length) {
    if (at + 27 > b.length || !startsWith(b, ascii("OggS"), at) || b[at + 4] !== 0) return null;
    const segments = b[at + 26]!;
    const body = at + 27 + segments;
    if (body > b.length) return null;
    const lacing = b.subarray(at + 27, body);
    const end = lacing.reduce((sum, n) => sum + n, body);
    if (end > b.length) return null; // cut off

    if (pages === 0) {
      if (end - body < 19 || !startsWith(b, ascii("OpusHead"), body)) return null;
      serial = view.getUint32(at + 14, true);
      preSkip = le16(b, body + 10);
    } else if (view.getUint32(at + 14, true) !== serial) {
      return null; // a second stream, joined on or mixed in
    }

    let start = body;
    let pos = body;
    for (const n of lacing) {
      pos += n;
      if (n === 255) continue; // the packet goes on in the next segment
      // Packets 0 and 1 are OpusHead and OpusTags. A continued packet was counted on the page it began.
      if (!continued) {
        if (packets >= 2 && pos > start) samples += opusPacketSamples(b[start]!, pos - start > 1 ? b[start + 1]! : 0);
        packets += 1;
      }
      continued = false;
      start = pos;
    }
    if (pos > start && !continued) {
      if (packets >= 2) samples += opusPacketSamples(b[start]!, b[start + 1]!);
      packets += 1;
      continued = true;
    }

    const position = view.getBigUint64(at + 6, true);
    if (position !== NO_GRANULE && position > granule) granule = position;
    pages += 1;
    at = end;
  }
  if (packets < 3 || continued) return null;
  const longest = Math.max(samples, Number(granule)) - preSkip;
  return longest > 0 ? Math.ceil(longest / OPUS_PER_MS) : null;
}

/** Whether an audio file is a WhatsApp voice note Kitabo can read (B22 D9). Other audio is never sent out. */
export function checkVoiceNote(b: Uint8Array): VoiceNoteCheck {
  const durationMs = opusDurationMs(b);
  if (durationMs === null) return { ok: false, reason: "not_voice_note" };
  return durationMs > LIMITS.voiceMs ? { ok: false, reason: "voice_too_long" } : { ok: true, durationMs };
}

const CLASS_OF_DECLARED = (mime: string): FileClass | null =>
  mime === "application/pdf" ? "pdf"
  : mime.startsWith("image/") ? "image"
  : mime.startsWith("audio/") ? "audio"
  : null;

/**
 * Checks one downloaded file against SEC-32. `declaredMime` is Meta's `mime_type`: when present,
 * its class must match the bytes (a PDF named photo.jpg is refused, not guessed at).
 */
export function checkUpload(b: Uint8Array, declaredMime?: string): SniffResult {
  const file = sniffType(b);
  if (!file) return { ok: false, reason: "unknown_type" };
  if (declaredMime !== undefined) {
    const declared = CLASS_OF_DECLARED(declaredMime.split(";")[0]!.trim().toLowerCase());
    if (declared !== file.class) return { ok: false, reason: "type_mismatch" };
  }
  const max = file.class === "pdf" ? LIMITS.pdfBytes : file.class === "image" ? LIMITS.imageBytes : LIMITS.audioBytes;
  if (b.length > max) return { ok: false, reason: "too_large" };
  if (file.class !== "image") return { ok: true, file, bytes: b.length };
  const size = imageSize(b, file.mime);
  if (!size || size.width <= 0 || size.height <= 0) return { ok: false, reason: "bad_image_header" };
  if (size.width * size.height > LIMITS.imagePixels) return { ok: false, reason: "too_many_pixels" };
  return { ok: true, file, bytes: b.length, width: size.width, height: size.height };
}

/** The byte cap for a class, for checking while a download streams (D9). */
export function maxBytes(cls: FileClass): number {
  return cls === "pdf" ? LIMITS.pdfBytes : cls === "image" ? LIMITS.imageBytes : LIMITS.audioBytes;
}

/** The class Meta's declared type claims, used to cap a download before the bytes are seen. */
export function declaredClass(mime: string): FileClass | null {
  return CLASS_OF_DECLARED(mime.split(";")[0]!.trim().toLowerCase());
}
