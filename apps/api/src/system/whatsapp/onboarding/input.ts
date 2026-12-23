// B19 · Reading a stored WhatsApp message, shared with the books (B20–B22). Pure: no clock, no env, no I/O.

/** WhatsApp message types that carry a file. Only a connected number's files are ever fetched. */
export const MEDIA_TYPES: ReadonlySet<string> = new Set(["image", "document", "audio", "video", "sticker"]);

/** The inbound row as `wa_inbound_get` returns it: `type` + the redacted Meta message. */
export interface InboundView {
  type: string;
  payload: unknown;
}

/**
 * Text folded for matching typed answers: Unicode-normalised, lower case, anything that is not a
 * letter or digit becomes a space, runs of spaces collapse. "No, thanks!" → "no thanks".
 */
export function fold(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
