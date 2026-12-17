// Which reader a source goes to (aip §2, B20 plan flow step 2). Pure: the route comes from the
// source kind and our own sniffed MIME type (SEC-32), never from Meta's label or the file name.
import { detectAirtelLayout, type PdfTextPage } from "@kitabo/ai";

export const SOURCE_KINDS = [
  "momo_statement", "airtel_statement", "bank_statement", "receipt_image",
  "voice_note", "text_message", "sms_forward", "manual_web",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export type SourceRoute = "pdf" | "text" | "image" | "voice" | "unsupported";

/** Text kinds win (their stored object is our own JSON, D7); everything else goes by the sniffed MIME. */
export function routeSource(source: { kind: SourceKind; mime: string | null }): SourceRoute {
  if (source.kind === "text_message" || source.kind === "sms_forward") return "text";
  const mime = source.mime ?? "";
  if (mime === "application/pdf") return "pdf";
  if (mime === "image/jpeg" || mime === "image/png" || mime === "image/webp") return "image";
  if (mime.startsWith("audio/")) return "voice";
  return "unsupported";
}

export type PdfRoute = "airtel_pdf_text" | "statement_lines_llm" | "statement_scan_llm";

/**
 * aip §4.2: a known layout → its parser; any text layer → the LLM line reader over page text;
 * no text layer at all → the scan reader. A mix of text and scanned pages goes to the line reader:
 * the scanned pages read as blank, the statement won't reconcile, and every row goes to review (#7).
 */
export function routePdf(pages: readonly PdfTextPage[]): PdfRoute {
  if (pages.length === 0 || pages.every((p) => p.scanned)) return "statement_scan_llm";
  if (pages.every((p) => !p.scanned) && detectAirtelLayout(pages)) return "airtel_pdf_text";
  return "statement_lines_llm";
}
