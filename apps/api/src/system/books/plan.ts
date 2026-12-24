// planBooks (B20 step 6, aip §2 steps V → C): an extraction → categorise → planBatch → scoreConfidence →
// the flat op list `books_write_batch` applies in one transaction (D6). Pure apart from the categoriser's
// model call (through run(), invariant 15) and one read port for the rows already stored.
// Tenant, account, status and confidence are set here by code, never by a model (invariants 1, 7, 10).
import { createHash } from "node:crypto";
import {
  categoriseRows, fromStatementCandidate, fromTextCandidate, scoreConfidence,
  type AiDeps, type CategoriseHistory, type CategoriseRow, type Classification, type ConfidenceResult,
  type ExtractSignals, type HardRule, type PhoneTokenMap, type ReviewPolicy, type RuleContext, type StatementCandidate,
  type TextCandidate, type VoiceCandidate,
} from "@kitabo/ai";
import { ugMsisdn } from "@kitabo/country-packs";
import {
  addDays, businessDate, fingerprintInput, lineDeltaMinor, parseBusinessDate, planBatch, zonedLocalToInstant,
  type DedupeRow, type DedupeSourceKind, type Direction, type Kind, type OwnAccount, type PlanAction, type RefLeg,
} from "@kitabo/domain";
import { isLabelled } from "../questions/answer.ts";
import { counterpartyNameKey, phoneHash, phoneMask } from "../whatsapp/identity.ts";
import type { AccountProvider, Extracted } from "./extract.ts";

// ---------------------------------------------------------------- inputs

export interface BookAccount {
  id: string;
  kind: "mobile_money" | "cash" | "bank";
  provider: AccountProvider | null;
  archived: boolean;
}

export interface BooksContext {
  businessId: string;
  sourceId: string;
  job?: { queue: string; msgId: number } | null;
  currency: string;
  timeZone: string;
  /** When the message arrived (ISO instant). */
  receivedAt: string;
  accounts: readonly BookAccount[];
  /** The business's category ids by code (pack-seeded and custom). */
  categoryIds: ReadonlyMap<string, string>;
  customCategories: ReadonlyArray<{ code: string; name: string }>;
  rules: RuleContext;
  history: CategoriseHistory;
  policy: ReviewPolicy;
  /** PHONE_HASH_PEPPER: counterparty keys are HMACs, the same scheme as WhatsApp identity (B21 D6). */
  pepper: string;
}

/** What the store must return: every stored row that could match one of these keys or dates (B16). */
export interface ExistingQuery {
  accountIds: string[];
  externalRefs: string[];
  lineFingerprints: string[];
  fromDate: string;
  toDate: string;
}

export interface BooksDeps {
  ai: AiDeps;
  loadExisting: (q: ExistingQuery) => Promise<DedupeRow[]>;
}

// ---------------------------------------------------------------- output (the writer's op list)

/** domain.md §6. A voice note's proof is its time span (B22); its char span only picks the excerpt. */
export type Locator = { page: number; line: number } | { char_start: number; char_end: number } | { start_ms: number; end_ms: number };

/**
 * Who the money went to or came from, as `books_write_batch` upserts it (B21 D6). `key` is the dom §9
 * phone_hash when the phone is known, else an HMAC of the folded name. Never a raw phone (invariant 12).
 */
export interface BookCounterparty {
  key: string;
  by: "phone" | "name";
  display_name: string | null;
  phone_masked: string | null;
}

export interface BookTxn {
  account_id: string;
  kind: Kind;
  direction: Direction;
  /** Strings across JSON (invariant 3, V37). */
  amount_minor: string;
  currency: string;
  occurred_at: string;
  description: string | null;
  external_ref: string | null;
  ref_leg: RefLeg;
  line_fingerprint: string | null;
  balance_after_minor: string | null;
  /** A `g:` batch ref shared by both legs of an implied transfer. */
  transfer_group: string | null;
  category_id: string | null;
  counterparty: BookCounterparty | null;
  confidence_bp: number;
  confidence_signals: Record<string, unknown>;
  status: "confirmed" | "needs_review";
  extractor_version: string;
  prompt_version: string;
}

export type BookOp =
  | { op: "insert"; ref: string; txn: BookTxn; locator: Locator; excerpt: string | null }
  | { op: "attach"; to: string; locator: Locator; excerpt: string | null }
  | { op: "merge"; from: string; into: string }
  | { op: "link"; out: string; in: string }
  /** B25 D9: the wallet's balance before a reconciled statement's first line. The writer keeps the earliest one. */
  | { op: "opening"; account_id: string; balance_minor: string; date: string };

export type BooksOutcome =
  | "booked"            // at least one row inserted or attached
  | "nothing_found"     // read fine, no money lines
  | "unreadable"        // the reader failed or refused: the source goes to review (aip §7.3)
  | "not_bookkeeping"   // a text that isn't a money record (notice, question, other)
  | "waiting";          // image or voice: stored until a model can read it (D4)

export interface BooksPlan {
  outcome: BooksOutcome;
  ops: BookOp[];
  counts: { inserted: number; attached: number; confirmed: number; needs_review: number; skipped_no_amount: number };
  /** Statements only: true/false once reconciled; null for text or nothing to reconcile. */
  reconciled: boolean | null;
  /** Why it waits or why nothing was read; for the summary and the logs (no content). */
  reason: string | null;
  /**
   * B22 D2: what was heard for each voice row with no amount, cleaned like an excerpt (phones masked,
   * ≤ 200). The owner is asked to type these; nothing is guessed. Empty for other sources.
   */
  unpriced: string[];
}

// ---------------------------------------------------------------- helpers

/** Uganda mobile numbers in any spelling (SEC-30): the excerpt column refuses them, and logs never see them. */
const PHONE = /(?<!\d)(?:\+?256|0)?7\d{8}(?!\d)/g;
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
export function safeText(s: string, max = 200): string {
  return clip(s.replace(PHONE, "[phone]").replace(/\s+/g, " ").trim(), max);
}

/** Phones read aloud come back in groups ("0772 123 456"): the pack's wider pattern (B22, s78). */
const SPOKEN_PHONE = new RegExp(ugMsisdn.spoken_pattern, "g");
export function safeSpoken(s: string, max = 200): string {
  return safeText(s.replace(SPOKEN_PHONE, "[phone]"), max);
}

const HAS_PHONE = /(?<!\d)(?:\+?256|0)?7\d{8}(?!\d)/;
const TOKENS = /«P\d+»/g;
export const COUNTERPARTY_NAME_MAX = 80;

/**
 * The counterparty of one line (B21 D6). A phone token the reader's map resolves wins: key = phone_hash.
 * Otherwise a name keys it by HMAC of the folded name. A name that holds a phone number is never a key
 * (it would fold to "phone" for everyone once cleaned) and never shown. Neither → null (no rule offer).
 */
export function counterpartyOf(
  pepper: string, name: string | null, phoneToken: string | null, phones: PhoneTokenMap,
): BookCounterparty | null {
  const clean = name === null ? "" : name.replace(TOKENS, " ").replace(/\s+/g, " ").trim();
  const shown = clean !== "" && !HAS_PHONE.test(clean) ? safeText(clean, COUNTERPARTY_NAME_MAX) : null;
  const e164 = phoneToken === null ? undefined : phones.get(phoneToken);
  if (e164 !== undefined) {
    return { key: phoneHash(pepper, e164), by: "phone", display_name: shown, phone_masked: phoneMask(e164) };
  }
  if (shown === null) return null;
  const key = counterpartyNameKey(pepper, shown);
  return key === null ? null : { key, by: "name", display_name: shown, phone_masked: null };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad2 = (n: number) => String(n).padStart(2, "0");

/**
 * A statement time "as printed" (statement_lines@1 copies it) → local `YYYY-MM-DDTHH:MM[:SS]`. Strict:
 * ISO, D/M/Y (Uganda prints day first), or D Mon Y, each with an optional time and AM/PM. A date with
 * no time reads as 12:00 with `timeKnown: false`. Null when nothing parses: the row goes to review.
 */
export function parsePrintedTime(text: string): { local: string; timeKnown: boolean } | null {
  const t = text.trim().replace(/\s+/g, " ");
  let y: number, mo: number, d: number, rest: string;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](.*))?$/.exec(t);
  if (m) {
    [y, mo, d, rest] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ""];
  } else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d),? ?(.*)$/.exec(t))) {
    [d, mo, y, rest] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ""];
    if (m[3]!.length === 2) y += 2000;
  } else if ((m = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ ,-]+(\d{4}),? ?(.*)$/.exec(t))) {
    const i = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase());
    if (i < 0) return null;
    [d, mo, y, rest] = [Number(m[1]), i + 1, Number(m[3]), m[4] ?? ""];
  } else {
    return null;
  }
  const date = `${String(y).padStart(4, "0")}-${pad2(mo)}-${pad2(d)}`;
  let local = `${date}T12:00`;
  let timeKnown = false;
  if (rest !== "") {
    const tm = /^(\d{1,2}):(\d{2})(?::(\d{2}))? ?([AaPp][Mm])?$/.exec(rest.trim());
    if (!tm) return null;
    let h = Number(tm[1]);
    const ampm = tm[4]?.toLowerCase();
    // "13:45 PM" occurs on real statements: a 24-hour time with a stray marker keeps its hour.
    if (ampm && h >= 1 && h <= 12) h = (h % 12) + (ampm === "pm" ? 12 : 0);
    local = `${date}T${pad2(h)}:${tm[2]}${tm[3] ? `:${tm[3]}` : ""}`;
    timeKnown = true;
  }
  try {
    zonedLocalToInstant(local, "UTC"); // validates the calendar date and the clock
  } catch {
    return null;
  }
  return { local, timeKnown };
}

/** `retention_delete_after` (D3): the Kampala business date of extraction + the pack's days. */
export function retentionDeleteAfter(extractedAt: Date, timeZone: string, days: number): string {
  return addDays(businessDate(extractedAt, timeZone), days);
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** D8: a statement or SMS belongs to the business's one live wallet of that provider. */
export function pickAccount(accounts: readonly BookAccount[], provider: AccountProvider | null):
  { account: BookAccount; ambiguous: boolean; assumed: "cash" | null } {
  const live = accounts.filter((a) => !a.archived);
  const cash = live.filter((a) => a.kind === "cash").sort((a, b) => a.id.localeCompare(b.id))[0];
  if (provider !== null) {
    const wallets = live.filter((a) => a.kind === "mobile_money" && a.provider === provider).sort((a, b) => a.id.localeCompare(b.id));
    if (wallets.length === 1) return { account: wallets[0]!, ambiguous: false, assumed: null };
    // None or several: the rows go to review (account_ambiguous) and B21 lets the owner pick.
    const fallback = wallets[0] ?? cash;
    if (!fallback) throw new BooksError("no_account");
    return { account: fallback, ambiguous: true, assumed: wallets.length === 0 ? "cash" : null };
  }
  // A typed line names no wallet: shop owners mostly mean cash (domain.md §3). Recorded as an assumption.
  if (!cash) throw new BooksError("no_account");
  return { account: cash, ambiguous: false, assumed: "cash" };
}

export class BooksError extends Error {
  readonly code: "no_account" | "plan_mismatch";
  constructor(code: "no_account" | "plan_mismatch") {
    super(`books: ${code}`);
    this.code = code;
    this.name = "BooksError";
  }
}

/** SMS sender ids → the wallet they move money on. An AirtelCard load SMS is sent by Airtel Money. */
function walletOf(smsProvider: string | null): AccountProvider | null {
  if (smsProvider === "airtel_money" || smsProvider === "airtel_card") return "airtel_money";
  if (smsProvider === "mtn_momo") return "mtn_momo";
  return null;
}

// ---------------------------------------------------------------- one row before categorising

interface Draft {
  ref: string;
  cat: CategoriseRow;
  account: BookAccount;
  occurredAt: string;
  timeTrusted: boolean;
  businessDate: string;
  externalRef: string | null;
  balanceAfter: bigint | null;
  fingerprintBase: string | null;
  locator: Locator;
  excerpt: string | null;
  description: string | null;
  counterpartyName: string | null;
  counterparty: BookCounterparty | null;
  sourceKind: DedupeSourceKind;
  signals: ExtractSignals;
  flags: { reconciliation_failed: boolean; amount_disagrees: boolean; instructions_seen: boolean; date_out_of_bounds: boolean };
  notes: Record<string, unknown>;
  feeMinor: bigint | null;
}

const NO_SIGNALS: ExtractSignals = {
  balance_reconciled: false, amount_text_agrees: false, external_ref_present: false,
  receipt_total_matches_lines: false, efris_fdn_format_ok: false, legibility_poor: false,
};

function agreement(amount: bigint, model: string | null): { agrees: boolean; disagrees: boolean } {
  if (model === null || !/^\d+$/.test(model)) return { agrees: false, disagrees: false };
  const same = BigInt(model) === amount;
  return { agrees: same, disagrees: !same };
}

/** Candidates not booked: `n` all of them, `foreign` those in another currency (counted in `n` too). */
interface Skipped { n: number; foreign: number }

function statementDrafts(x: Extract<Extracted, { type: "statement" }>, ctx: BooksContext, skipped: Skipped): Draft[] {
  const ex = x.extraction;
  const { account, ambiguous, assumed } = pickAccount(ctx.accounts, x.provider);
  const reconciled = ex.reconciliation?.ok === true;
  const failed = ex.reconciliation !== null && !reconciled;
  const received = Date.parse(ctx.receivedAt);
  const drafts: Draft[] = [];
  ex.candidates.forEach((c: StatementCandidate, i) => {
    if (c.amount_minor === null || c.amount_minor < 1n) { skipped.n++; return; }
    const reasons: string[] = [...c.review_reasons];
    if (ambiguous) reasons.push("account_ambiguous");
    let local = c.occurred_local ?? null;
    let timeKnown = local !== null;
    if (local === null) {
      const p = parsePrintedTime(c.occurred_text);
      if (p) ({ local, timeKnown } = p);
    }
    let at: Date;
    if (local === null) {
      reasons.push("date_unparsed");
      at = new Date(received);
    } else {
      at = zonedLocalToInstant(local, ctx.timeZone);
    }
    const ref = `r:${i + 1}`;
    const cp = counterpartyOf(ctx.pepper, c.counterparty.name, c.counterparty.phone_token, x.phones);
    const cat = fromStatementCandidate({ ...c, review_reasons: reasons as StatementCandidate["review_reasons"] }, {
      ref, provider: x.provider, currency: ctx.currency, account_id: account.id, account_kind: account.kind,
      counterparty_key: cp?.key ?? null,
    });
    const agree = agreement(c.amount_minor, c.model_amount_minor);
    const occurredAt = at.toISOString();
    drafts.push({
      ref, cat, account, occurredAt, timeTrusted: timeKnown && local !== null,
      businessDate: businessDate(at, ctx.timeZone),
      externalRef: c.external_ref, balanceAfter: c.balance_after_minor,
      fingerprintBase: c.external_ref === null && local !== null
        ? fingerprintInput(occurredAt, c.amount_minor, c.direction, c.balance_after_minor) : null,
      locator: c.locator,
      excerpt: safeText([c.occurred_text, c.description, c.amount_text].filter(Boolean).join(" ")),
      description: c.description ? safeText(c.description) : null,
      counterpartyName: c.counterparty.name,
      counterparty: cp,
      sourceKind: "statement",
      signals: {
        ...NO_SIGNALS, balance_reconciled: reconciled, amount_text_agrees: agree.agrees,
        external_ref_present: c.external_ref !== null, legibility_poor: ex.flags.legibility === "poor",
      },
      flags: {
        reconciliation_failed: failed, amount_disagrees: agree.disagrees, instructions_seen: ex.flags.instructions_seen,
        date_out_of_bounds: at.getTime() > received + 86_400_000,
      },
      notes: { ...(assumed ? { account_assumed: assumed } : {}), ...(x.scanReason ? { scan: x.scanReason } : {}) },
      feeMinor: c.fee_minor,
    });
  });
  return drafts;
}

/**
 * The starting balance a reconciled statement gives its wallet (domain.md §3): the balance before its first line, on
 * that line's day. None when the statement didn't reconcile, when the wallet is a guess, when a line wasn't booked,
 * or when the first line isn't clearly the earliest: a wrong date would put every later balance out.
 */
function openingOp(x: Extract<Extracted, { type: "statement" }>, drafts: readonly Draft[], ctx: BooksContext): Extract<BookOp, { op: "opening" }> | null {
  const { candidates, reconciliation } = x.extraction;
  const [line, first] = [candidates[0], drafts[0]];
  if (reconciliation?.ok !== true || line === undefined || first === undefined || drafts.length !== candidates.length) return null;
  const { account, ambiguous, assumed } = pickAccount(ctx.accounts, x.provider);
  if (ambiguous || assumed !== null || account.kind === "cash") return null;
  if (drafts.some((d) => d.flags.date_out_of_bounds || d.cat.review_reasons.includes("date_unparsed") || d.businessDate < first.businessDate)) return null;
  const delta = lineDeltaMinor({ direction: line.direction, amountMinor: line.amount_minor, feeMinor: line.fee_minor, balanceAfterMinor: line.balance_after_minor });
  if (delta === null || line.balance_after_minor === null) return null;
  return { op: "opening", account_id: account.id, balance_minor: (line.balance_after_minor - delta).toString(), date: first.businessDate };
}

function textDrafts(x: Extract<Extracted, { type: "text" | "voice" }>, ctx: BooksContext, skipped: Skipped, unpriced: string[]): Draft[] {
  const ex = x.extraction;
  const voice = x.type === "voice";
  const message = voice ? x.transcript : x.message;
  const clean = voice ? safeSpoken : safeText;
  const drafts: Draft[] = [];
  ex.candidates.forEach((c: TextCandidate, i) => {
    const span = c.locator ?? { char_start: 0, char_end: Math.max(1, message.length) };
    if (c.amount_minor === null || c.amount_minor < 1n) {
      skipped.n++;
      if (voice) unpriced.push(clean(message.slice(span.char_start, span.char_end)));
      return;
    }
    // The books hold the business currency only (B04 trigger). A row the SMS shows in another known
    // code ("USD 23.60") is not booked, not converted: no rate is guessed (found live in s63).
    if (c.currency !== null && c.currency !== ctx.currency) { skipped.n++; skipped.foreign++; return; }
    const { account, ambiguous, assumed } = pickAccount(ctx.accounts, walletOf(c.provider));
    const reasons: string[] = [...c.review_reasons];
    if (ambiguous) reasons.push("account_ambiguous");
    // The time isn't known (B13): the arrival instant when the date is "today by arrival", else noon local.
    const at = c.date_source === "arrival"
      ? new Date(ctx.receivedAt)
      : zonedLocalToInstant(`${parseBusinessDate(c.business_date)}T12:00`, ctx.timeZone);
    const ref = `r:${i + 1}`;
    const cp = counterpartyOf(ctx.pepper, c.counterparty.name, c.counterparty.phone_token, ex.phoneTokens);
    const cat = fromTextCandidate({ ...c, review_reasons: reasons as TextCandidate["review_reasons"] }, {
      ref, sms_pattern: ex.sms_pattern, account_id: account.id, account_kind: account.kind,
      counterparty_key: cp?.key ?? null,
    });
    const agree = agreement(c.amount_minor, c.model_amount_minor);
    // Invariant 5: a voice row's proof is where it was said in the clip (voice-llm.ts timeLocator).
    const locator: Locator = voice ? (c as VoiceCandidate).time_locator : span;
    drafts.push({
      ref, cat, account, occurredAt: at.toISOString(), timeTrusted: false,
      businessDate: c.business_date, externalRef: c.external_ref, balanceAfter: c.balance_after_minor,
      fingerprintBase: null, locator,
      excerpt: clean(message.slice(span.char_start, span.char_end)),
      description: c.description ? clean(c.description) : null,
      counterpartyName: c.counterparty.name,
      counterparty: cp,
      sourceKind: voice ? "voice" : ex.sms_pattern !== null ? "sms" : "text",
      signals: { ...NO_SIGNALS, amount_text_agrees: agree.agrees, external_ref_present: c.external_ref !== null },
      flags: {
        reconciliation_failed: false, amount_disagrees: agree.disagrees, instructions_seen: ex.flags.instructions_seen,
        date_out_of_bounds: false, // text_llm and sms_regex bound the date themselves (B13)
      },
      notes: assumed ? { account_assumed: assumed } : {},
      feeMinor: c.fee_minor,
    });
  });
  return drafts;
}

// ---------------------------------------------------------------- the plan

/** A row as the planner and writer see it: the main leg, or the fee leg split from it (domain.md §8). */
interface Leg {
  ref: string;
  draft: Draft;
  leg: RefLeg;
  amount: bigint;
  direction: Direction;
  classification: Classification;
  /** sha256 of fingerprintInput (domain.md §7); the fee leg hashes the same input + "|fee". */
  fingerprint: string | null;
}

export async function planBooks(extracted: Extracted, ctx: BooksContext, deps: BooksDeps): Promise<BooksPlan> {
  const empty = (outcome: BooksOutcome, reconciled: boolean | null, reason: string | null, skipped = 0): BooksPlan =>
    ({ outcome, ops: [], counts: { inserted: 0, attached: 0, confirmed: 0, needs_review: 0, skipped_no_amount: skipped }, reconciled, reason, unpriced: [...unpriced] });

  const unpriced: string[] = [];
  if (extracted.type === "waiting") return empty("waiting", null, extracted.reason);

  const skipped: Skipped = { n: 0, foreign: 0 };
  let drafts: Draft[];
  let reconciled: boolean | null = null;
  if (extracted.type === "statement") {
    const ex = extracted.extraction;
    reconciled = ex.reconciliation === null ? null : ex.reconciliation.ok;
    if (ex.status === "unreadable" || ex.status === "refused" || ex.status === "invalid_output") {
      return empty("unreadable", reconciled, extracted.scanReason ?? ex.status);
    }
    if (ex.status === "not_bookkeeping") return empty("not_bookkeeping", null, "not_a_statement");
    drafts = statementDrafts(extracted, ctx, skipped);
  } else {
    const ex = extracted.extraction;
    if (ex.status === "unreadable" || ex.status === "refused" || ex.status === "invalid_output") return empty("unreadable", null, ex.status);
    // B31 D9: a question, a correction or anything else gets its own reply (questions/answer.ts), typed or
    // spoken. A spoken "notice" is more likely misheard (s78): "couldn't hear, please type it".
    if (ex.intent !== "record_transaction") {
      return extracted.type === "voice" && !isLabelled(ex.intent) ? empty("unreadable", null, "voice_not_money") : empty("not_bookkeeping", null, ex.intent ?? ex.status);
    }
    drafts = textDrafts(extracted, ctx, skipped, unpriced);
  }
  if (drafts.length === 0) {
    const reason = skipped.n === 0 ? null : skipped.foreign === skipped.n ? "foreign_currency" : "no_amount";
    return empty(skipped.n > 0 ? "unreadable" : "nothing_found", reconciled, reason, skipped.n);
  }

  // ---- categorise (rules first; the model only for rows no rule decides, B15)
  const { results } = await categoriseRows(deps.ai, drafts.map((d) => d.cat), ctx.rules, {
    businessId: ctx.businessId, sourceId: ctx.sourceId, job: ctx.job ?? null, customCategories: ctx.customCategories,
  });
  const byRef = new Map(results.map((r) => [r.ref, r.classification]));

  // ---- legs: main, then its fee (same provider ID, ref_leg fee, ADR-0017)
  const legs: Leg[] = [];
  for (const d of drafts) {
    const c = byRef.get(d.ref);
    if (!c) throw new BooksError("plan_mismatch");
    const fp = (suffix: string) => (d.fingerprintBase === null ? null : sha256(d.fingerprintBase + suffix));
    legs.push({ ref: d.ref, draft: d, leg: "main", amount: d.cat.amount_minor!, direction: d.cat.direction, classification: c, fingerprint: fp("") });
    if (c.fee && d.feeMinor !== null && d.feeMinor > 0n) {
      legs.push({
        ref: `${d.ref}:fee`, draft: d, leg: "fee", amount: d.feeMinor, direction: "out",
        classification: { ...c, kind: c.fee.kind, category_code: c.fee.category_code, alternatives: [], fee: null, counter_account: null },
        fingerprint: fp("|fee"),
      });
    }
  }

  const rows: DedupeRow[] = legs.map((l) => ({
    id: l.ref, account_id: l.draft.account.id, external_ref: l.draft.externalRef, direction: l.direction, ref_leg: l.leg,
    amount_minor: l.amount, currency: l.draft.cat.currency ?? ctx.currency, occurred_at: l.draft.occurredAt, time_trusted: l.draft.timeTrusted,
    business_date: l.draft.businessDate, line_fingerprint: l.fingerprint, kind: l.classification.kind,
    kind_hint: l.leg === "main" ? l.draft.cat.kind_hint : null, status: "needs_review", merged_into_id: null,
    counterparty_key: l.draft.cat.counterparty_key, counterparty_name: l.draft.counterpartyName,
    source_kind: l.draft.sourceKind, counter_account: l.leg === "main" ? l.classification.counter_account : null,
    implied_leg: false, transfer_group_id: null,
  }));

  // ---- what is stored already (B16 loads by account, keys and a ±2-day window)
  const dates = rows.map((r) => r.business_date).sort();
  const existing = await deps.loadExisting({
    accountIds: [...new Set(rows.map((r) => r.account_id!))],
    externalRefs: [...new Set(rows.flatMap((r) => (r.external_ref ? [r.external_ref] : [])))],
    lineFingerprints: [...new Set(rows.flatMap((r) => (r.line_fingerprint ? [r.line_fingerprint] : [])))],
    fromDate: addDays(parseBusinessDate(dates[0]!), -2),
    toDate: addDays(parseBusinessDate(dates.at(-1)!), 2),
  });
  const ownAccounts: OwnAccount[] = ctx.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, kind: a.kind, provider: a.provider }));
  const actions = planBatch(rows, existing, ownAccounts);
  if (actions.length !== legs.length) throw new BooksError("plan_mismatch");

  // ---- confidence + ops
  const ops: BookOp[] = [];
  const counts = { inserted: 0, attached: 0, confirmed: 0, needs_review: 0, skipped_no_amount: skipped.n };
  const legByRef = new Map(legs.map((l) => [l.ref, l]));
  const catId = (code: string) => ctx.categoryIds.get(code) ?? null;

  for (const a of actions) {
    const l = legByRef.get(a.row);
    if (!l) throw new BooksError("plan_mismatch");
    const d = l.draft;
    if (a.op === "attach") {
      ops.push({ op: "attach", to: a.to, locator: d.locator, excerpt: d.excerpt });
      counts.attached++;
      continue;
    }
    ops.push(...insertOps(a, l, ctx, catId, counts));
  }
  if (extracted.type === "statement") {
    const opening = openingOp(extracted, drafts, ctx);
    if (opening !== null) ops.push(opening);
  }

  return { outcome: "booked", ops, counts, reconciled, reason: null, unpriced };
}

function insertOps(
  a: Extract<PlanAction, { op: "insert" }>, l: Leg, ctx: BooksContext,
  catId: (code: string) => string | null, counts: BooksPlan["counts"],
): BookOp[] {
  const d = l.draft;
  const c = l.classification;
  const t = a.transfer;
  const reasons = [...d.cat.review_reasons];
  const willPair = t.type === "link" || t.type === "replace_implied" || t.type === "implied_leg";

  // The kind and category the row is stored with. A transfer must be a pair at commit (invariant 6):
  // only an implied pair is inserted as `transfer`; link / merge make the other two (B16 SQL). An
  // unpaired transfer is stored as the pack default for its direction and goes to review (B21 asks).
  let kind: Kind = c.kind;
  let code = c.category_code;
  const fallback = ctx.rules.pack.defaults[l.direction];
  if (t.type === "implied_leg") {
    kind = "transfer"; code = "own_transfer";
  } else if (c.kind === "transfer") {
    kind = fallback.kind; code = fallback.category_code;
    if (!willPair && t.type !== "ask") reasons.push("transfer_unpaired");
  }
  const scoredKind: Kind = willPair ? "transfer" : kind;
  const scoredCode = willPair ? "own_transfer" : code;

  const score: ConfidenceResult = scoreConfidence({
    extractor_version: d.cat.extractor_version, amount_minor: l.amount, currency: d.cat.currency, direction: l.direction,
    counterparty_key: d.cat.counterparty_key, signals: d.signals,
    flags: {
      ...d.flags,
      multiple_duplicates: a.hard_rules.includes("multiple_duplicates"),
      ref_conflict: a.hard_rules.includes("ref_conflict"),
    },
    review_reasons: reasons,
    classification: { kind: scoredKind, category_code: scoredCode, category_source: c.category_source, hard_rules: c.hard_rules as HardRule[] },
  }, ctx.history, ctx.policy);

  const signals: Record<string, unknown> = {
    formula_version: score.formula_version, extract_bp: score.extract_bp, class_bp: score.class_bp,
    signals: score.signals, hard_rules: score.hard_rules, ask_about: score.ask_about,
    category_source: score.category_source, rule_id: c.rule_id,
    categoriser_prompt: c.prompt_version, alternatives: c.alternatives, ...d.notes,
    // B16's matcher needs these on stored rows and they have no column: the store reads them back.
    dedupe: {
      time_trusted: d.timeTrusted,
      kind_hint: l.leg === "main" ? d.cat.kind_hint : null,
      counter_account: l.leg === "main" ? c.counter_account : null,
    },
  };
  if (a.conflict_with !== null) Object.assign(signals, { conflict_with: a.conflict_with, provider_ref: d.externalRef });
  if (a.ask.length > 0) signals.ask = a.ask;

  const group = t.type === "implied_leg" ? `g:${l.ref}` : null;
  const txn: BookTxn = {
    account_id: d.account.id, kind, direction: l.direction, amount_minor: l.amount.toString(), currency: d.cat.currency ?? ctx.currency,
    occurred_at: d.occurredAt, description: d.description,
    external_ref: a.conflict_with !== null ? null : d.externalRef, ref_leg: l.leg,
    line_fingerprint: a.conflict_with !== null ? null : l.fingerprint,
    balance_after_minor: l.leg === "main" && d.balanceAfter !== null ? d.balanceAfter.toString() : null,
    transfer_group: group, category_id: catId(code),
    // The fee is paid to the provider, not to the line's counterparty.
    counterparty: l.leg === "main" ? d.counterparty : null,
    confidence_bp: score.confidence_bp, confidence_signals: signals, status: score.status,
    extractor_version: d.cat.extractor_version,
    // The extractor's prompt, else the categoriser's when the model chose the category, else 'none' (B04).
    prompt_version: d.cat.prompt_version ?? c.prompt_version ?? "none",
  };
  counts.inserted++;
  counts[score.status === "confirmed" ? "confirmed" : "needs_review"]++;

  const ops: BookOp[] = [{ op: "insert", ref: l.ref, txn, locator: d.locator, excerpt: d.excerpt }];
  if (a.absorb !== null) ops.push({ op: "merge", from: a.absorb, into: l.ref });
  if (t.type === "link") {
    ops.push(l.direction === "out" ? { op: "link", out: l.ref, in: t.id } : { op: "link", out: t.id, in: l.ref });
  } else if (t.type === "replace_implied") {
    ops.push({ op: "merge", from: t.id, into: l.ref });
  } else if (t.type === "implied_leg") {
    // The other side (cash, usually) was never recorded: the system creates it, same proof (domain.md §4).
    ops.push({
      op: "insert", ref: `${l.ref}#implied`, locator: d.locator, excerpt: d.excerpt,
      txn: {
        ...txn, account_id: t.account_id, direction: l.direction === "out" ? "in" : "out",
        external_ref: null, line_fingerprint: null, balance_after_minor: null, counterparty: null,
        confidence_signals: { ...signals, implied_leg: true },
      },
    });
    counts.inserted++;
    counts[score.status === "confirmed" ? "confirmed" : "needs_review"]++;
  }
  return ops;
}
