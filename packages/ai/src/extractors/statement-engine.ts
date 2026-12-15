// The path both statement extractors share (aip §3, §8; domain.md §8; ADR-0010; invariants 3, 5, 7).
// Each page is read by a caller-supplied `readPage`; this module merges the pages, parses every
// amount by code, reconciles, re-runs only the first broken page once on the stronger model, and
// marks every candidate for review if the statement still doesn't add up. No DB writes, no logs.
import { reconcileStatement, type ReconcileFailure, type ReconcileLine } from "@kitabo/domain";
import { parseStatementAmount, signDisagrees } from "./normalise.ts";
import type { StatementLineOutput, StatementPageOutput } from "./statement-page-schema.ts";

export type PageStatus = "ok" | "refused" | "invalid_output" | "unreadable";

export interface PageResult {
  status: PageStatus;
  /** The page's merged output; null when the page failed. */
  output: StatementPageOutput | null;
}

/** Reads one page (0-based index); "retry" is the aip §8 re-run on the stronger model. */
export type ReadPage = (pageIndex: number, startAt: "first" | "retry") => Promise<PageResult>;

export interface StatementContext {
  /** From the job payload that trusted SQL wrote (SEC-26), never from the model. */
  businessId: string;
  sourceId?: string | null;
  job?: { queue: string; msgId: number } | null;
  /** The statement currency's minor-unit exponent (UGX = 0, V36). */
  currencyExponent: number;
  /** The last known balance before this statement, for the continuity check (domain.md §8 check 3). */
  prior?: { balanceAfterMinor: bigint; contiguous: boolean } | null;
}

export type ExtractionStatus = "ok" | "partial" | "unreadable" | "not_bookkeeping" | "refused" | "invalid_output";

export type ReviewReason =
  | "reconciliation_failed"
  | "statement_incomplete"
  | "amount_unparsed"
  | "fee_unparsed"
  | "balance_unparsed"
  | "sign_disagrees"
  | "model_amount_disagrees"
  | "unknown_phone_token";

export interface StatementCandidate {
  occurred_text: string;
  /** `YYYY-MM-DDTHH:MM` wall-clock time, when a deterministic parser could read it; code converts it in Africa/Kampala (invariant 4). */
  occurred_local?: string | null;
  amount_text: string;
  /** Parsed by code from amount_text; null when it didn't parse. */
  amount_minor: bigint | null;
  /** The model's own reading, kept only as an agreement signal (B15). Null from a deterministic parser. */
  model_amount_minor: string | null;
  direction: "in" | "out";
  fee_text: string | null;
  fee_minor: bigint | null;
  balance_after_text: string | null;
  balance_after_minor: bigint | null;
  external_ref: string | null;
  provider_txn_type: string | null;
  counterparty: { name: string | null; phone_token: string | null };
  description: string;
  efris_fdn: null;
  locator: { page: number; line: number };
  extractor_version: string;
  /** Null for deterministic parsers (aip §3). */
  prompt_version: string | null;
  needs_review: boolean;
  review_reasons: ReviewReason[];
}

export interface StatementHeaderResult {
  provider: "mtn_momo" | "airtel_money" | "unknown";
  period_from_text: string | null;
  period_to_text: string | null;
  opening_balance_text: string | null;
  closing_balance_text: string | null;
  wallet_last3: string | null;
}

export interface StatementReconciliation {
  ok: boolean;
  failures: ReconcileFailure[];
  /** 1-based page and line of the first broken line, after any re-run. */
  firstBroken: { page: number; line: number } | null;
  continuityGap: boolean;
  /** The 1-based page re-run on the stronger model, if any (at most one, aip §8). */
  rerunPage: number | null;
}

export interface StatementExtraction {
  status: ExtractionStatus;
  extractor: { id: string; version: string };
  /** `id@version`, recorded on every transaction (invariant 5). */
  extractor_version: string;
  /** Null for deterministic parsers (aip §3). */
  prompt_version: string | null;
  statement: StatementHeaderResult | null;
  candidates: StatementCandidate[];
  /** Filled by code, never by the model. Null when there was nothing to reconcile. */
  reconciliation: StatementReconciliation | null;
  flags: { legibility: "good" | "poor"; instructions_seen: boolean; not_a_financial_document: boolean; header_conflict: boolean };
  pages: { page: number; status: PageStatus }[];
}

const EMPTY_HEADER: StatementHeaderResult = {
  provider: "unknown", period_from_text: null, period_to_text: null, opening_balance_text: null, closing_balance_text: null, wallet_last3: null,
};

export const emptyPageOutput = (): StatementPageOutput => ({
  header: { ...EMPTY_HEADER }, lines: [], flags: { legibility: "good", instructions_seen: false, not_a_financial_document: false },
});

/**
 * Merges headers in order: the opening and period start come from the first part that prints
 * them, the closing and period end from the last. Two different non-null values for a field that
 * should appear once is a conflict (flagged; the statement can then only reach review).
 */
export function mergeHeaders(parts: readonly (StatementPageOutput | null)[]): {
  header: StatementHeaderResult; openingPart: number | null; closingPart: number | null; conflict: boolean;
} {
  const header: StatementHeaderResult = { ...EMPTY_HEADER };
  let openingPart: number | null = null;
  let closingPart: number | null = null;
  let conflict = false;
  const once = <K extends "opening_balance_text" | "wallet_last3" | "period_from_text">(k: K, v: string | null, i: number) => {
    if (v === null) return;
    if (header[k] === null) {
      header[k] = v;
      if (k === "opening_balance_text") openingPart = i;
    } else if (header[k] !== v) conflict = true;
  };
  parts.forEach((p, i) => {
    if (!p) return;
    const h = p.header;
    if (h.provider !== "unknown") {
      if (header.provider === "unknown") header.provider = h.provider;
      else if (header.provider !== h.provider) conflict = true;
    }
    once("opening_balance_text", h.opening_balance_text, i);
    once("wallet_last3", h.wallet_last3, i);
    once("period_from_text", h.period_from_text, i);
    if (h.period_to_text !== null) header.period_to_text = h.period_to_text;
    if (h.closing_balance_text !== null) {
      if (header.closing_balance_text !== null && header.closing_balance_text !== h.closing_balance_text) conflict = true;
      header.closing_balance_text = h.closing_balance_text;
      closingPart = i;
    }
  });
  return { header, openingPart, closingPart, conflict };
}

/** Joins the chunk outputs of one page into one page output. */
export function mergeChunkOutputs(parts: readonly StatementPageOutput[]): StatementPageOutput {
  const merged = emptyPageOutput();
  merged.header = mergeHeaders(parts).header;
  for (const p of parts) {
    merged.lines.push(...p.lines);
    if (p.flags.legibility === "poor") merged.flags.legibility = "poor";
    merged.flags.instructions_seen ||= p.flags.instructions_seen;
    merged.flags.not_a_financial_document ||= p.flags.not_a_financial_document;
  }
  return merged;
}

type Field = "amount" | "fee" | "balance";

/** Code's parse of one printed money field (invariant 3). Fees and balances may be zero; amounts may not. */
function parseField(text: string, exponent: number, field: Field): { minor: bigint | null; sign: "in" | "out" | null } {
  const r = parseStatementAmount(text, exponent);
  if (!r.ok) return { minor: r.reason === "zero" && field !== "amount" ? 0n : null, sign: null };
  if (field === "balance" && r.sign === "out") return { minor: null, sign: r.sign }; // a negative wallet balance: don't guess
  return { minor: r.minor, sign: r.sign };
}

function toCandidate(
  l: StatementLineOutput, page: number, exponent: number, versions: { extractor: string; prompt: string },
  allowedTokens: ReadonlySet<string>,
): { candidate: StatementCandidate; recon: ReconcileLine } {
  const reasons: ReviewReason[] = [];
  const amount = parseField(l.amount_text, exponent, "amount");
  const fee = l.fee_text === null ? { minor: 0n, sign: null } : parseField(l.fee_text, exponent, "fee");
  const balance = l.balance_after_text === null ? { minor: null, sign: null } : parseField(l.balance_after_text, exponent, "balance");
  if (amount.minor === null) reasons.push("amount_unparsed");
  if (fee.minor === null) reasons.push("fee_unparsed");
  if (balance.minor === null) reasons.push("balance_unparsed");
  const signConflict = signDisagrees(amount.sign, l.direction);
  if (signConflict) reasons.push("sign_disagrees");
  if (amount.minor !== null && BigInt(l.amount_minor) !== amount.minor) reasons.push("model_amount_disagrees");
  let token = l.phone_token;
  if (token !== null && !allowedTokens.has(token)) {
    reasons.push("unknown_phone_token");
    token = null;
  }
  return {
    candidate: {
      occurred_text: l.occurred_text, amount_text: l.amount_text, amount_minor: amount.minor, model_amount_minor: l.amount_minor,
      direction: l.direction, fee_text: l.fee_text, fee_minor: fee.minor, balance_after_text: l.balance_after_text,
      balance_after_minor: balance.minor, external_ref: l.external_ref, provider_txn_type: l.provider_txn_type,
      counterparty: { name: l.counterparty_name, phone_token: token }, description: l.description, efris_fdn: null,
      locator: { page, line: l.line_no }, extractor_version: versions.extractor, prompt_version: versions.prompt,
      needs_review: reasons.length > 0, review_reasons: reasons,
    },
    // A printed sign that contradicts the direction makes the line unreconcilable: code doesn't pick a side.
    recon: { direction: l.direction, amountMinor: signConflict ? null : amount.minor, feeMinor: fee.minor, balanceAfterMinor: balance.minor },
  };
}

function overallStatus(pages: readonly PageResult[]): ExtractionStatus {
  const ok = pages.filter((p) => p.status === "ok");
  if (ok.length > 0 && ok.every((p) => p.output!.flags.not_a_financial_document)) return "not_bookkeeping";
  if (ok.length === pages.length) return "ok";
  if (ok.length > 0) return "partial";
  const kinds = new Set(pages.map((p) => p.status));
  if (kinds.size === 1 && (kinds.has("refused") || kinds.has("invalid_output"))) return [...kinds][0] as ExtractionStatus;
  return "unreadable";
}

export interface EngineInput {
  pageCount: number;
  readPage: ReadPage;
  ctx: StatementContext;
  extractor: { id: string; version: string };
  promptVersion: string;
  /** Tokens the model may return (text: the tokeniser map; scans: none). */
  allowedTokens: ReadonlySet<string>;
  /** 1-based page number in the source document for each page read; defaults to 1…pageCount. */
  pageNumbers?: readonly number[];
}

export async function extractStatement(input: EngineInput): Promise<StatementExtraction> {
  const { pageCount, readPage, ctx } = input;
  const extractorVersion = `${input.extractor.id}@${input.extractor.version}`;
  const versions = { extractor: extractorVersion, prompt: input.promptVersion };
  const pageNo = (i: number) => input.pageNumbers?.[i] ?? i + 1;
  if (input.pageNumbers && input.pageNumbers.length !== pageCount) throw new RangeError("pageNumbers must have one entry per page");

  const pages: PageResult[] = [];
  for (let i = 0; i < pageCount; i++) pages.push(await readPage(i, "first"));

  const build = () => {
    const merged = mergeHeaders(pages.map((p) => p.output));
    const candidates: StatementCandidate[] = [];
    const recon: ReconcileLine[] = [];
    const lineAt: { page: number; line: number }[] = [];
    const lineIndexPage: number[] = [];
    pages.forEach((p, i) => {
      if (!p.output) return;
      const lines = [...p.output.lines].sort((a, b) => a.line_no - b.line_no);
      for (const l of lines) {
        const c = toCandidate(l, pageNo(i), ctx.currencyExponent, versions, input.allowedTokens);
        candidates.push(c.candidate);
        recon.push(c.recon);
        lineAt.push(c.candidate.locator);
        lineIndexPage.push(i);
      }
    });
    const opening = merged.header.opening_balance_text === null ? null : parseField(merged.header.opening_balance_text, ctx.currencyExponent, "balance").minor;
    const closing = merged.header.closing_balance_text === null ? null : parseField(merged.header.closing_balance_text, ctx.currencyExponent, "balance").minor;
    const result = reconcileStatement({ openingMinor: opening, closingMinor: closing, lines: recon, prior: ctx.prior ?? null });
    return { merged, candidates, result, lineAt, lineIndexPage };
  };

  /** aip §8: the page of the first broken line; else the page that should carry the broken balance. */
  const pageToRerun = (b: ReturnType<typeof build>): number => {
    if (b.result.firstBrokenLine !== null) return b.lineIndexPage[b.result.firstBrokenLine]!;
    const checks = new Set(b.result.failures.map((f) => f.check));
    if (checks.has("missing_opening") || checks.has("continuity")) return b.merged.openingPart ?? 0;
    return b.merged.closingPart ?? pageCount - 1;
  };

  let built = build();
  let status = overallStatus(pages);
  let rerunPage: number | null = null;
  // Re-run only when every page was read: a refused page is never retried (ADR-0009), and an
  // incomplete statement goes to review anyway.
  if (status === "ok" && pageCount > 0 && (!built.result.ok || built.merged.conflict)) {
    rerunPage = pageToRerun(built);
    pages[rerunPage] = await readPage(rerunPage, "retry");
    built = build();
    status = overallStatus(pages);
  }

  const reconciled = built.result.ok && !built.merged.conflict;
  const flags = { legibility: "good" as "good" | "poor", instructions_seen: false, not_a_financial_document: false, header_conflict: built.merged.conflict };
  for (const p of pages) {
    if (!p.output) continue;
    if (p.output.flags.legibility === "poor") flags.legibility = "poor";
    flags.instructions_seen ||= p.output.flags.instructions_seen;
    flags.not_a_financial_document ||= p.output.flags.not_a_financial_document;
  }

  // Invariant 7: never "mostly accepted". Any failure sends every line to review.
  const statementReason: ReviewReason | null = status !== "ok" ? "statement_incomplete" : !reconciled ? "reconciliation_failed" : null;
  if (statementReason) {
    for (const c of built.candidates) {
      c.review_reasons.unshift(statementReason);
      c.needs_review = true;
    }
  }

  const nothingToReconcile = status === "not_bookkeeping" || pages.every((p) => p.output === null);
  return {
    status,
    extractor: input.extractor,
    extractor_version: extractorVersion,
    prompt_version: input.promptVersion,
    statement: nothingToReconcile ? null : built.merged.header,
    candidates: status === "not_bookkeeping" ? [] : built.candidates,
    reconciliation: nothingToReconcile ? null : {
      ok: reconciled,
      failures: built.result.failures,
      firstBroken: built.result.firstBrokenLine === null ? null : built.lineAt[built.result.firstBrokenLine]!,
      continuityGap: built.result.continuityGap,
      rerunPage: rerunPage === null ? null : pageNo(rerunPage),
    },
    flags,
    pages: pages.map((p, i) => ({ page: pageNo(i), status: p.status })),
  };
}
