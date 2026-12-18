// `airtel_pdf_text`: the deterministic parser for Airtel Money PDF statements (aip §3, B11).
// No model and no network: positioned text in, candidates out. Rules learned from real samples
// (evals/samples/README.md, git-ignored):
// - read the three amount columns by token order, not by x: one text object can hold two of them,
//   and other extractors glue them together without a space;
// - direction comes from the Credited/Debited column, never from the wording;
// - times print a meaningless AM/PM after a 24-hour time;
// - a row can continue at the top of the next page;
// - the statement reconciles whole or every line goes to review (domain.md §8, invariant 7).
import { reconcileStatement } from "@kitabo/domain";
import type { PdfTextItem, PdfTextPage } from "../pdf/types.ts";
import { parseStatementAmount } from "./normalise.ts";
import type {
  ReviewReason,
  StatementCandidate,
  StatementContext,
  StatementExtraction,
  StatementHeaderResult,
} from "./statement-engine.ts";

export const AIRTEL_PDF_EXTRACTOR = { id: "airtel_pdf_text", version: "1.0.1" } as const;
const EXTRACTOR_VERSION = `${AIRTEL_PDF_EXTRACTOR.id}@${AIRTEL_PDF_EXTRACTOR.version}`;

/** Items whose baselines differ by at most this many points share a visual line. */
const LINE_TOLERANCE_PT = 2;
/** How far left of a column's header text an item may start and still belong to it. */
const COLUMN_SLACK_PT = 2;
const DESCRIPTION_MAX = 120;

const TITLE = "Balance statement for the period";
const TABLE_TITLE = "Detailed Statement";
const HEADER_WORDS = new Set(["Date &", "Time", "Details", "Credited", "Debited", "Balance", "DebitedBalance", "CreditedDebitedBalance"]);
const FOOTER = /^Need Help\?/;

const DATE = /^(\d{2})\/(\d{2})\/(\d{2})$/;
const TIME = /^(\d{2}):(\d{2})(?:\s*(?:AM|PM))?$/i;
const TXN_ID = /^\((\d{6,})\)$/;
const PERIOD = /^(\d{1,2} [A-Za-z]{3} \d{4}) to (\d{1,2} [A-Za-z]{3} \d{4})$/;
const ACCOUNT_NO = /^\d{9,12}$/;
/** One comma-grouped amount at the start of a string: "204,575147,032" → "204,575". */
const GROUPED = /^\d{1,3}(?:,\d{3})*(?:\.\d+)?/;
const EMPTY_CELL = "--";

interface Line {
  y: number;
  items: PdfTextItem[];
}

interface Columns {
  /** Items left of this are in the Date & Time column. */
  detailsX: number;
  /** Items at or right of this are amounts. */
  amountsX: number;
}

interface RawRow {
  page: number;
  line: number;
  date: string;
  time: string | null;
  /** One entry per visual line of the details cell; each holds that line's text objects. */
  details: { y: number; parts: string[] }[];
  txnId: string | null;
  amountTokens: string[];
  badTokens: boolean;
  stray: boolean;
}

/** Group a page's items into visual lines, top to bottom, each sorted left to right. */
function toLines(items: readonly PdfTextItem[]): Line[] {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Line[] = [];
  for (const it of sorted) {
    const last = lines.at(-1);
    if (last && Math.abs(it.y - last.y) <= LINE_TOLERANCE_PT) last.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines;
}

function findColumns(page: PdfTextPage | undefined): Columns | null {
  if (!page) return null;
  const details = page.items.find((i) => i.str === "Details");
  const credited = page.items.find((i) => i.str.startsWith("Credited"));
  if (!details || !credited || credited.x <= details.x) return null;
  return { detailsX: details.x - COLUMN_SLACK_PT, amountsX: credited.x - COLUMN_SLACK_PT };
}

/** True when the pages look like an Airtel Money statement this parser knows. */
export function detectAirtelLayout(pages: readonly PdfTextPage[]): boolean {
  const first = pages[0];
  if (!first || first.scanned) return false;
  const has = (pred: (s: string) => boolean) => first.items.some((i) => pred(i.str));
  return has((s) => s.startsWith(TITLE)) && has((s) => s === TABLE_TITLE) && findColumns(first) !== null;
}

/** Split one amount-column text object into tokens: "20,000 --" → 2, "204,575147,032" → 2, "20,000--" → 2 (Q45). */
export function splitAmountTokens(text: string): string[] | null {
  const out: string[] = [];
  for (const word of text.trim().split(/\s+/)) {
    if (word === EMPTY_CELL) {
      out.push(EMPTY_CELL);
      continue;
    }
    let rest = word;
    while (rest) {
      // An empty cell glued to the end of an amount, with no space (Q45). Only at the very end.
      if (rest === EMPTY_CELL && rest !== word) {
        out.push(EMPTY_CELL);
        break;
      }
      const m = GROUPED.exec(rest);
      if (!m) return null;
      out.push(m[0]);
      rest = rest.slice(m[0].length);
    }
  }
  return out;
}

function parseHeader(page: PdfTextPage, tableTop: number) {
  const lines = toLines(page.items.filter((i) => i.y < tableTop));
  const header: StatementHeaderResult = {
    provider: "airtel_money",
    period_from_text: null,
    period_to_text: null,
    opening_balance_text: null,
    closing_balance_text: null,
    wallet_last3: null,
  };
  let totalInText: string | null = null;
  let totalOutText: string | null = null;
  for (const line of lines) {
    const texts = line.items.map((i) => i.str);
    const valueAfter = (label: string) => {
      const at = line.items.findIndex((i) => i.str === label);
      if (at < 0) return undefined;
      return line.items.slice(at + 1).find((i) => GROUPED.test(i.str))?.str ?? null;
    };
    for (const t of texts) {
      const p = PERIOD.exec(t);
      if (p) {
        header.period_from_text = p[1]!;
        header.period_to_text = p[2]!;
      }
    }
    if (texts.some((t) => t.startsWith(TITLE))) {
      const acct = texts.find((t) => ACCOUNT_NO.test(t));
      if (acct) header.wallet_last3 = acct.slice(-3);
    }
    const debited = valueAfter("Total Money Debited");
    if (debited !== undefined) totalOutText = debited;
    const credited = valueAfter("Total Money Credited");
    if (credited !== undefined) totalInText = credited;
    const opening = valueAfter("Opening Balance");
    if (opening !== undefined) header.opening_balance_text = opening;
    const closing = valueAfter("Closing Balance");
    if (closing !== undefined) header.closing_balance_text = closing;
  }
  return { header, totalInText, totalOutText };
}

function collectRows(pages: readonly PdfTextPage[], cols: Columns, tableTop: number): RawRow[] {
  const rows: RawRow[] = [];
  let cur: RawRow | null = null;
  for (const page of pages) {
    let lineOnPage = 0;
    for (const line of toLines(page.items)) {
      if (page.page === pages[0]!.page && line.y <= tableTop) continue;
      for (const it of line.items) {
        if (it.str === TABLE_TITLE || HEADER_WORDS.has(it.str) || FOOTER.test(it.str)) continue;
        if (it.x < cols.detailsX && DATE.test(it.str)) {
          cur = { page: page.page, line: ++lineOnPage, date: it.str, time: null, details: [], txnId: null, amountTokens: [], badTokens: false, stray: false };
          rows.push(cur);
          continue;
        }
        if (!cur) continue; // text above the first row that isn't a header: not part of any transaction
        if (it.x < cols.detailsX) {
          if (TIME.test(it.str) && cur.time === null) cur.time = it.str;
          else cur.stray = true;
        } else if (it.x < cols.amountsX) {
          const id = TXN_ID.exec(it.str);
          if (id && cur.txnId === null) cur.txnId = id[1]!;
          else if (cur.txnId !== null) cur.stray = true; // a row ends at its transaction ID
          else {
            const last = cur.details.at(-1);
            if (last && last.y === line.y) last.parts.push(it.str);
            else cur.details.push({ y: line.y, parts: [it.str] });
          }
        } else {
          const toks = splitAmountTokens(it.str);
          if (toks) cur.amountTokens.push(...toks);
          else cur.badTokens = true;
        }
      }
    }
  }
  return rows;
}

/** Join wrapped details lines; a line starting with "/" continues a word ("T" + "/A" → "T/A"). */
function joinLines(lines: readonly string[]): string {
  return lines.reduce((acc, l) => (acc === "" ? l : l.startsWith("/") ? acc + l : `${acc} ${l}`), "");
}

function splitDetails(rows: RawRow["details"]): { type: string | null; counterparty: string | null; description: string } {
  const details = rows.map((d) => d.parts);
  const description = joinLines(details.map((d) => d.join(" ")));
  if (details.length === 0) return { type: null, counterparty: null, description };
  const [first, ...more] = details;
  let type: string | null = null;
  let restFirst: string;
  if (first!.length > 1) {
    // The type is its own text object: ["Money Sent", "to …"].
    type = first![0]!;
    restFirst = first!.slice(1).join(" ");
  } else {
    const m = /^(null|Money \S+)\s+(.*)$/.exec(first![0]!);
    if (m) {
      type = m[1]!;
      restFirst = m[2]!;
    } else restFirst = first![0]!;
  }
  const cp = joinLines([restFirst, ...more.map((d) => d.join(" "))]).replace(/^(?:to|from)\s+/i, "").trim();
  return { type, counterparty: cp || null, description };
}

function occurredLocal(date: string, time: string | null): string | null {
  const d = DATE.exec(date);
  const t = time ? TIME.exec(time) : null;
  if (!d || !t) return null;
  const [dd, mm, yy] = [Number(d[1]), Number(d[2]), d[3]!];
  const [hh, mi] = [Number(t[1]), Number(t[2])];
  const days = new Date(Date.UTC(2000 + Number(yy), mm, 0)).getUTCDate();
  if (mm < 1 || mm > 12 || dd < 1 || dd > days || hh > 23 || mi > 59) return null;
  return `20${yy}-${d[2]}-${d[1]}T${t[1]}:${t[2]}`;
}

function emptyResult(status: StatementExtraction["status"], pages: readonly PdfTextPage[]): StatementExtraction {
  return {
    status,
    extractor: { ...AIRTEL_PDF_EXTRACTOR },
    extractor_version: EXTRACTOR_VERSION,
    prompt_version: null,
    statement: null,
    candidates: [],
    reconciliation: null,
    flags: { legibility: "good", instructions_seen: false, not_a_financial_document: false, header_conflict: false },
    pages: pages.map((p) => ({ page: p.page, status: "unreadable" as const })),
  };
}

export function airtelPdfText(pages: readonly PdfTextPage[], ctx: Pick<StatementContext, "currencyExponent" | "prior">): StatementExtraction {
  if (pages.length === 0 || pages.some((p) => p.scanned) || !detectAirtelLayout(pages)) return emptyResult("unreadable", pages);
  const first = pages[0]!;
  const cols = findColumns(first)!;
  const timeHeader = first.items.find((i) => i.str === "Time" && i.x < cols.detailsX);
  const tableTop = Math.max(first.items.find((i) => i.str === "Details")!.y, timeHeader?.y ?? 0);

  const { header, totalInText, totalOutText } = parseHeader(first, tableTop);
  const exp = ctx.currencyExponent;
  const money = (t: string | null) => {
    if (t === null) return null;
    const r = parseStatementAmount(t, exp);
    return r.ok ? r.minor : null;
  };

  const rows = collectRows(pages, cols, tableTop);
  const candidates: StatementCandidate[] = rows.map((row) => {
    const reasons: ReviewReason[] = [];
    const { type, counterparty, description } = splitDetails(row.details);
    const [creditT, debitT, balanceT] = row.amountTokens;
    const shapeOk = !row.badTokens && row.amountTokens.length === 3 && (creditT === EMPTY_CELL) !== (debitT === EMPTY_CELL);
    const direction: "in" | "out" = creditT !== EMPTY_CELL && creditT !== undefined ? "in" : "out";
    const amountText = shapeOk ? (direction === "in" ? creditT! : debitT!) : row.amountTokens.join(" ");
    const amountMinor = shapeOk ? money(amountText) : null;
    const balanceText = shapeOk ? balanceT! : null;
    const balanceMinor = shapeOk && balanceT !== EMPTY_CELL ? money(balanceT!) : null;
    const local = occurredLocal(row.date, row.time);
    if (amountMinor === null || amountMinor <= 0n) reasons.push("amount_unparsed");
    if (balanceMinor === null) reasons.push("balance_unparsed");
    if (local === null || row.txnId === null || row.stray) reasons.push("statement_incomplete");
    return {
      occurred_text: row.time ? `${row.date} ${row.time}` : row.date,
      occurred_local: local,
      amount_text: amountText,
      amount_minor: amountMinor !== null && amountMinor > 0n ? amountMinor : null,
      model_amount_minor: null,
      direction,
      fee_text: null, // Airtel's debit already includes the charge and prints no fee column
      fee_minor: 0n,
      balance_after_text: balanceText,
      balance_after_minor: balanceMinor,
      external_ref: row.txnId,
      provider_txn_type: type,
      counterparty: { name: counterparty, phone_token: null },
      description: description.slice(0, DESCRIPTION_MAX),
      efris_fdn: null,
      locator: { page: row.page, line: row.line },
      extractor_version: EXTRACTOR_VERSION,
      prompt_version: null,
      needs_review: reasons.length > 0,
      review_reasons: reasons,
    };
  });

  const result = reconcileStatement({
    openingMinor: money(header.opening_balance_text),
    closingMinor: money(header.closing_balance_text),
    lines: candidates.map((c) => ({
      direction: c.direction,
      amountMinor: c.amount_minor,
      feeMinor: c.fee_minor,
      balanceAfterMinor: c.balance_after_minor,
    })),
    prior: ctx.prior ?? null,
    printedTotals: { inMinor: money(totalInText), outMinor: money(totalOutText) },
  });
  const incomplete = candidates.some((c) => c.review_reasons.includes("statement_incomplete"));
  const reconciled = result.ok && !incomplete && candidates.length > 0;
  if (!reconciled) {
    for (const c of candidates) {
      if (!c.review_reasons.includes("reconciliation_failed")) c.review_reasons.push("reconciliation_failed");
      c.needs_review = true;
    }
  }

  return {
    status: candidates.length === 0 ? "unreadable" : "ok",
    extractor: { ...AIRTEL_PDF_EXTRACTOR },
    extractor_version: EXTRACTOR_VERSION,
    prompt_version: null,
    statement: header,
    candidates,
    reconciliation: {
      ok: reconciled,
      failures: result.failures,
      firstBroken: result.firstBrokenLine === null ? null : candidates[result.firstBrokenLine]!.locator,
      continuityGap: result.continuityGap,
      rerunPage: null,
    },
    flags: { legibility: "good", instructions_seen: false, not_a_financial_document: false, header_conflict: false },
    pages: pages.map((p) => ({ page: p.page, status: "ok" as const })),
  };
}
