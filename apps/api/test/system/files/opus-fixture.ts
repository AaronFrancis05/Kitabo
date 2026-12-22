// A minimal OGG/Opus voice note for tests (B22): an OpusHead page, an OpusTags page, then 20 ms SILK packets,
// 50 to a page. The same layout as sniff.test.ts builds; the bytes are invented, not audio.
const PRE_SKIP = 312;
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const le = (n: bigint, size: number): number[] => Array.from({ length: size }, (_, i) => Number((n >> BigInt(8 * i)) & 255n));
const page = (granule: bigint, packets: number[][]): number[] => {
  const lacing = packets.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]);
  return [...ascii("OggS"), 0, 0, ...le(granule, 8), ...le(7n, 4), ...le(0n, 8), lacing.length, ...lacing, ...packets.flat()];
};
const HEAD = [...ascii("OpusHead"), 1, 1, ...le(BigInt(PRE_SKIP), 2), ...le(16_000n, 4), 0, 0, 0];
const TAGS = [...ascii("OpusTags"), ...Array<number>(8).fill(0)];
const PACKET = [9 << 3, 1, 2];

/** A voice note of about `ms` milliseconds, as checkVoiceNote reads it. */
export function opusNote(ms: number): Uint8Array {
  const pages = [page(0n, [HEAD]), page(0n, [TAGS])];
  const total = Math.ceil((ms * 48 + PRE_SKIP) / 960);
  for (let done = 0; done < total; done += 50) {
    const n = Math.min(50, total - done);
    const claimed = done + n === total ? ms * 48 + PRE_SKIP : 0;
    pages.push(page(BigInt(claimed), Array<number[]>(n).fill(PACKET)));
  }
  return Uint8Array.from(pages.flat());
}
