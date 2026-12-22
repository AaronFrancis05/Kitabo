// extractSource (B20 step 6, aip §2): one routed source → one extraction, or a reason it waits.
// Takes pages already in memory, so a password-protected PDF read inside the ingest job is never
// written anywhere decrypted (D2). Pure apart from the model calls the extractors make through run()
// (caps first, invariant 15); no DB writes and no logs, so a rerun is safe (#8).
import {
  airtelPdfText, extractText, imageWaitReason, pdfPageText, statementLinesLlm, statementScanLlm,
  STATEMENT_SCAN_EXTRACTOR, voiceLlm, type AiDeps, type ImageExtractor, type ImageWaitReason, type LLMImageMediaType,
  type PdfTextPage, type PhoneTokenMap, type StatementContext, type StatementExtraction, type TextExtraction,
  type Transcript, type VoiceExtraction,
} from "@kitabo/ai";
import { businessDate } from "@kitabo/domain";
import { routePdf, type PdfRoute } from "./route.ts";

export type AccountProvider = "mtn_momo" | "airtel_money";

/** Everything here comes from the source row and the business row (SEC-26), never from a payload. */
export interface ExtractContext {
  businessId: string;
  sourceId: string;
  job?: { queue: string; msgId: number } | null;
  /** The business's ISO currency and its minor-unit exponent (UGX: 0, V36). */
  currency: string;
  currencyExponent: number;
  /** When the message arrived (ISO instant): the base for "today" and for dates a source lacks. */
  receivedAt: string;
  /** The business's time zone (Africa/Kampala for UG, invariant 4). */
  timeZone: string;
  /** The account's last known balance, for the continuity check (domain.md §8); null when unknown. */
  prior?: StatementContext["prior"];
}

export interface ExtractDeps {
  ai: AiDeps;
  /** B20 registers `unavailableImageExtractor`; B14 swaps in the real one (D4). */
  imageExtractor: ImageExtractor;
}

export type SourceInput =
  /** `bytes` are needed only by the scan reader (a one-page PDF is sent whole). */
  | { route: "pdf"; pages: readonly PdfTextPage[]; bytes: Uint8Array }
  | { route: "text"; message: string }
  | { route: "image"; mediaType: LLMImageMediaType; bytes: Uint8Array; width: number; height: number }
  /** A voice note with no reader yet (no Sunbird key, D7): it waits. */
  | { route: "voice" }
  /** B22: a voice note Sunbird heard. `durationMs` is read from the file by code (sniff.ts), never from Sunbird. */
  | { route: "voice_transcript"; transcript: Transcript; durationMs: number };

export type WaitingFor = "image_model" | "voice_model";

export type Extracted =
  | {
      type: "statement"; pdfRoute: PdfRoute; extraction: StatementExtraction; provider: AccountProvider | null; scanReason: string | null;
      /** «Pn» → E.164 from the LLM reader's tokeniser: worker memory only, resolved to hash + mask by the planner (aip §5.4). */
      phones: PhoneTokenMap;
    }
  | { type: "text"; extraction: TextExtraction; message: string }
  /** B22: `transcript` is worker memory only: never stored, logged or queued (D11). */
  | { type: "voice"; extraction: VoiceExtraction; transcript: string }
  | { type: "waiting"; waitingFor: WaitingFor; reason: ImageWaitReason | "no_voice_model" };

/** The statement's provider: a known parser says it; an LLM reader's header may (never trusted for tenant). */
function statementProvider(route: PdfRoute, x: StatementExtraction): AccountProvider | null {
  if (route === "airtel_pdf_text") return "airtel_money";
  const p = x.statement?.provider;
  return p === "mtn_momo" || p === "airtel_money" ? p : null;
}

/** A scan we can't send: every page unreadable, so the source goes to review with no call (aip §7.3). */
function unreadableScan(pages: readonly PdfTextPage[]): StatementExtraction {
  return {
    status: "unreadable", extractor: STATEMENT_SCAN_EXTRACTOR,
    extractor_version: `${STATEMENT_SCAN_EXTRACTOR.id}@${STATEMENT_SCAN_EXTRACTOR.version}`,
    prompt_version: null, statement: null, candidates: [], reconciliation: null,
    flags: { legibility: "good", instructions_seen: false, not_a_financial_document: false, header_conflict: false },
    pages: pages.map((p) => ({ page: p.page, status: "unreadable" as const })),
  };
}

async function extractPdf(input: Extract<SourceInput, { route: "pdf" }>, ctx: ExtractContext, deps: ExtractDeps): Promise<Extracted> {
  const sctx: StatementContext = {
    businessId: ctx.businessId, sourceId: ctx.sourceId, job: ctx.job ?? null,
    currencyExponent: ctx.currencyExponent, prior: ctx.prior ?? null,
  };
  const pdfRoute = routePdf(input.pages);
  let extraction: StatementExtraction;
  let scanReason: string | null = null;
  let phones: PhoneTokenMap = new Map();
  if (pdfRoute === "airtel_pdf_text") {
    extraction = airtelPdfText(input.pages, sctx);
  } else if (pdfRoute === "statement_lines_llm") {
    const { phoneTokens, ...rest } = await statementLinesLlm(input.pages.map(pdfPageText), sctx, deps.ai);
    extraction = rest;
    phones = phoneTokens; // memory only: the planner turns tokens into hash + mask (aip §5.4)
  } else if (!deps.ai.llm.capabilities.pdfInput || input.pages.length === 1) {
    // A one-page scan is sent whole. Without PDF input (Groq, V67) statementScanLlm makes no call and says why.
    const { reason, ...rest } = await statementScanLlm([{ page: 1, pdfBase64: Buffer.from(input.bytes).toString("base64") }], sctx, deps.ai);
    extraction = rest;
    scanReason = reason;
  } else {
    // Cutting a scan into one-page PDFs needs a PDF writer we don't have yet (B10): no call, review.
    extraction = unreadableScan(input.pages);
    scanReason = "multi_page_scan_unsplit";
  }
  return { type: "statement", pdfRoute, extraction, provider: statementProvider(pdfRoute, extraction), scanReason, phones };
}

export async function extractSource(input: SourceInput, ctx: ExtractContext, deps: ExtractDeps): Promise<Extracted> {
  switch (input.route) {
    case "pdf":
      return extractPdf(input, ctx, deps);
    case "text": {
      const extraction = await extractText(input.message, {
        businessId: ctx.businessId, sourceId: ctx.sourceId, job: ctx.job ?? null, currency: ctx.currency,
        businessDate: businessDate(new Date(ctx.receivedAt), ctx.timeZone),
      }, deps.ai);
      return { type: "text", extraction, message: input.message };
    }
    case "image": {
      // D4: provider first, then the extractor; the placeholder is never called.
      const wait = imageWaitReason(deps.ai.llm, deps.imageExtractor);
      if (wait !== null) return { type: "waiting", waitingFor: "image_model", reason: wait };
      const r = await deps.imageExtractor.extract(
        { mediaType: input.mediaType, base64: Buffer.from(input.bytes).toString("base64"), width: input.width, height: input.height },
        { businessId: ctx.businessId, sourceId: ctx.sourceId, job: ctx.job ? `${ctx.job.queue}:${ctx.job.msgId}` : null },
        deps.ai,
      );
      return { type: "waiting", waitingFor: "image_model", reason: r.reason };
    }
    case "voice_transcript": {
      const extraction = await voiceLlm(input.transcript, {
        businessId: ctx.businessId, sourceId: ctx.sourceId, job: ctx.job ?? null, currency: ctx.currency,
        businessDate: businessDate(new Date(ctx.receivedAt), ctx.timeZone), durationMs: input.durationMs,
      }, deps.ai);
      return { type: "voice", extraction, transcript: input.transcript.text };
    }
    case "voice":
      return { type: "waiting", waitingFor: "voice_model", reason: "no_voice_model" };
  }
}
