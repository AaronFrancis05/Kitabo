// statement_scan_llm (aip §3, §4.2 step 3): scanned statement pages as PDF bytes, already cut to
// one scanned page each by the caller (PDF handling is B10/Q21). One page per call keeps the
// {page, line} locator exact. Scans need PDF input, which only the Anthropic adapter has: with
// Groq (V67) this makes NO call and returns `unreadable`, so the statement goes to review and no
// money is spent (B12 decision, s25). Images can't be phone-tokenised (ADR-0012 §5, aip §5.4),
// so the prompt forbids copying numbers and any phone_token the model returns is dropped.
import { wrapDocument, type RandomBytes } from "../document.ts";
import { run, type AiDeps } from "../run.ts";
import { extractStatement, type PageResult, type StatementContext, type StatementExtraction } from "./statement-engine.ts";
import { StatementPage, type StatementPageOutput } from "./statement-page-schema.ts";

export const STATEMENT_SCAN_EXTRACTOR = { id: "statement_scan_llm", version: "1.0.0" } as const;
export const STATEMENT_SCAN_PROMPT = "statement_scan@1";

/** One scanned page: its 1-based number in the source PDF and a single-page PDF, base64 (V72). */
export interface ScannedPage {
  page: number;
  pdfBase64: string;
}

export interface StatementScanDeps extends AiDeps {
  randomBytes?: RandomBytes;
}

export type StatementScanResult = StatementExtraction & { reason: "provider_cannot_read_pdf" | null };

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export async function statementScanLlm(pages: readonly ScannedPage[], ctx: StatementContext, deps: StatementScanDeps): Promise<StatementScanResult> {
  for (const p of pages) {
    if (!Number.isSafeInteger(p.page) || p.page < 1) throw new RangeError("page must be a positive integer");
    if (!BASE64.test(p.pdfBase64)) throw new RangeError("pdfBase64 must be base64 without newlines (V72)");
  }
  const extractorVersion = `${STATEMENT_SCAN_EXTRACTOR.id}@${STATEMENT_SCAN_EXTRACTOR.version}`;

  if (!deps.llm.capabilities.pdfInput) {
    return {
      status: "unreadable", reason: "provider_cannot_read_pdf",
      extractor: STATEMENT_SCAN_EXTRACTOR, extractor_version: extractorVersion, prompt_version: STATEMENT_SCAN_PROMPT,
      statement: null, candidates: [], reconciliation: null,
      flags: { legibility: "good", instructions_seen: false, not_a_financial_document: false, header_conflict: false },
      pages: pages.map((p) => ({ page: p.page, status: "unreadable" })),
    };
  }

  const readPage = async (pageIndex: number, startAt: "first" | "retry"): Promise<PageResult> => {
    const r = await run<StatementPageOutput>(deps, {
      purpose: "statement_scan", promptId: STATEMENT_SCAN_PROMPT, schema: StatementPage,
      // The note is fixed text: no tenant data, no page content (the PDF carries that).
      user: wrapDocument("One scanned page of a mobile-money statement, attached as a PDF.", deps.randomBytes),
      documents: [{ kind: "pdf", base64: pages[pageIndex]!.pdfBase64 }],
      businessId: ctx.businessId, sourceId: ctx.sourceId ?? null, job: ctx.job ?? null, extractorVersion, startAt,
    });
    if (r.outcome === "ok") return { status: "ok", output: r.data };
    // One page per call: a truncated scan page can't be split further here.
    return { status: r.outcome === "refused" ? "refused" : r.outcome === "invalid" ? "invalid_output" : "unreadable", output: null };
  };

  const result = await extractStatement({
    pageCount: pages.length, readPage, ctx, extractor: STATEMENT_SCAN_EXTRACTOR, promptVersion: STATEMENT_SCAN_PROMPT,
    allowedTokens: new Set(), pageNumbers: pages.map((p) => p.page),
  });
  return { ...result, reason: null };
}
