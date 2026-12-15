// Page text → numbered lines → chunks (aip §4.2.5). One page per call; a page with more than 60
// non-empty lines is split into 60-line chunks so the output fits max_tokens without streaming.
// Line numbers are physical lines of the page text (1-based, blank lines counted), so the
// {page, line} locator points at the real line; blank lines are not sent.

export const CHUNK_LINES = 60;

export interface NumberedLine {
  lineNo: number;
  text: string;
}

export function numberPageLines(page: string): NumberedLine[] {
  return page
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((text, i) => ({ lineNo: i + 1, text: text.trimEnd() }))
    .filter((l) => l.text.trim() !== "");
}

export function chunkLines(lines: readonly NumberedLine[], size = CHUNK_LINES): NumberedLine[][] {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError("chunk size must be a positive integer");
  const chunks: NumberedLine[][] = [];
  for (let i = 0; i < lines.length; i += size) chunks.push(lines.slice(i, i + size));
  return chunks;
}

/** Halves a chunk after a truncated answer (aip §11: split the chunk once). */
export function splitChunk(chunk: readonly NumberedLine[]): [NumberedLine[], NumberedLine[]] {
  const mid = Math.ceil(chunk.length / 2);
  return [chunk.slice(0, mid), chunk.slice(mid)];
}

/** The text the model sees: "[n] line", so it can return the line number of each row. */
export function renderChunk(chunk: readonly NumberedLine[]): string {
  return chunk.map((l) => `[${l.lineNo}] ${l.text}`).join("\n");
}
