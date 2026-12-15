// Shapes shared by the text extractors (sms_regex, text_llm) and extractText (aip §3, §4.3, B13).
// Pure data: no DB writes, no logs. Every number here was parsed or checked by code (invariants 3, 7).
import type { PhoneTokenMap } from "../phone-tokens.ts";

export type TextIntent = "record_transaction" | "correction" | "question_about_books" | "other";
export type TextLanguage = "en" | "lg" | "mixed" | "other";
export type TextStatus = "ok" | "partial" | "unreadable" | "not_bookkeeping" | "refused" | "invalid_output";

export type TextReviewReason =
  /** The amount has numerals, but code couldn't parse them. */
  | "amount_unparsed"
  /** The amount has no numerals (e.g. Luganda words, Q36): the model read it, code can't confirm it. */
  | "amount_not_code_checked"
  /** Code's parse of amount_text differs from the model's amount_minor. */
  | "amount_disagrees"
  /** An excerpt the model returned isn't in the message. */
  | "excerpt_not_found"
  | "date_invalid"
  /** More than 1 day after the message's business date (aip §7.3). */
  | "date_in_future"
  | "date_older_than_90d"
  /** A date the code can't confirm (an SMS date in an unknown format). */
  | "date_not_code_checked"
  | "fee_unparsed"
  | "balance_unparsed"
  | "unknown_phone_token"
  | "instructions_seen"
  /** The message had more than the per-message cap; the rest were dropped. */
  | "too_many_transactions";

/** Characters in the message as received (UTF-16 code units, as JS strings count them). */
export interface CharLocator {
  char_start: number;
  char_end: number;
}

export interface TextCandidate {
  amount_text: string;
  /** Parsed by code from amount_text; null when it didn't parse. */
  amount_minor: bigint | null;
  /** The model's own reading, kept only as an agreement signal (B15). Null from sms_regex. */
  model_amount_minor: string | null;
  direction: "in" | "out";
  occurred_text: string | null;
  /** `YYYY-MM-DD` in Africa/Kampala. The time isn't known; B20 decides occurred_at (invariant 4). */
  business_date: string;
  time_known: false;
  counterparty: { name: string | null; phone_token: string | null };
  description: string;
  /** The provider's transaction id, from a country-pack SMS pattern only. */
  external_ref: string | null;
  fee_text: string | null;
  fee_minor: bigint | null;
  balance_after_text: string | null;
  balance_after_minor: bigint | null;
  /** Span of the candidate in the message; null when no excerpt could be located. */
  locator: CharLocator | null;
  /** `id@version` (invariant 5). */
  extractor_version: string;
  /** Null for deterministic extractors (aip §3). */
  prompt_version: string | null;
  needs_review: boolean;
  review_reasons: TextReviewReason[];
}

export interface TextExtraction {
  status: TextStatus;
  extractor: { id: string; version: string };
  extractor_version: string;
  prompt_version: string | null;
  /** Null when nothing was read (unreadable, refused, invalid_output). sms_regex sets record_transaction. */
  intent: TextIntent | null;
  language: TextLanguage | null;
  candidates: TextCandidate[];
  flags: { instructions_seen: boolean };
  /** Token → E.164, in memory only: never logged, stored or sent (invariant 12). */
  phoneTokens: PhoneTokenMap;
}

export interface TextContext {
  /** From verified identity or the job row (invariant 1), never from the model. */
  businessId: string;
  /** The Kampala business date of the message, `YYYY-MM-DD` (invariant 4: never read from the clock). */
  businessDate: string;
  /** The currency's minor-unit exponent (UGX = 0, V36). */
  exponent: number;
  sourceId?: string | null;
  job?: { queue: string; msgId: number } | null;
}

export function withReview(reasons: TextReviewReason[]): { needs_review: boolean; review_reasons: TextReviewReason[] } {
  const unique = [...new Set(reasons)];
  return { needs_review: unique.length > 0, review_reasons: unique };
}
