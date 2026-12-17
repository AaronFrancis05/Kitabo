// Shapes shared by the text extractors (sms_regex, text_llm) and extractText (aip §3, §4.3, B13).
// Pure data: no DB writes, no logs. Every number here was parsed or checked by code (invariants 3, 7).
import type { SmsNoticeReason } from "@kitabo/country-packs";
import type { PhoneTokenMap } from "../phone-tokens.ts";

/** aip §7.3: a date more than this many days after the business date is impossible. */
export const MAX_FUTURE_DAYS = 1;
/** Older than this is allowed, but flagged for review (B13 plan). */
export const MAX_PAST_DAYS = 90;

/** "notice": a forwarded SMS where no money moved (a reminder, limit change, advert or failed payment). */
export type TextIntent = "record_transaction" | "correction" | "question_about_books" | "notice" | "other";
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
  /** A printed SMS time within 1 hour of midnight: the provider's clock may put it on the wrong day (Q37). */
  | "date_near_midnight"
  /** A currency code or symbol that isn't in the pack's currency table: no amount is parsed (invariant 3). */
  | "currency_unknown"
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
  /** ISO code from the SMS, the amount's mark or the business currency (code, never the model); null when unknown. */
  currency: string | null;
  /** The model's own reading in minor units, kept only as an agreement signal (B15). Null from sms_regex. */
  model_amount_minor: string | null;
  direction: "in" | "out";
  occurred_text: string | null;
  /** `YYYY-MM-DD` in Africa/Kampala. The time isn't known; B20 decides occurred_at (invariant 4). */
  business_date: string;
  /** Where business_date came from: words in the text, the SMS's printed date, or the WhatsApp arrival date. */
  date_source: "text" | "sms" | "arrival";
  time_known: false;
  counterparty: { name: string | null; phone_token: string | null };
  description: string;
  /** The SMS sender's pack id (e.g. airtel_money); null from text_llm. */
  provider: string | null;
  /** "transfer" when the pattern says this is one leg of a move between the owner's own accounts (invariant 6). */
  kind_hint: "transfer" | null;
  /** The provider's transaction id, digits only, from a country-pack SMS pattern only. */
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
  /** Set when intent is "notice": the pack notice that matched, or nulls when text_llm said so. Nothing is recorded. */
  notice: { pattern_id: string | null; reason: SmsNoticeReason | null } | null;
  language: TextLanguage | null;
  candidates: TextCandidate[];
  flags: { instructions_seen: boolean };
  /** Token → E.164, in memory only: never logged, stored or sent (invariant 12). */
  phoneTokens: PhoneTokenMap;
  /** The country-pack SMS pattern that read the message (B20: the categoriser's `sms_pattern`); null otherwise. */
  sms_pattern: string | null;
}

export interface TextContext {
  /** From verified identity or the job row (invariant 1), never from the model. */
  businessId: string;
  /** The Kampala business date of the message, `YYYY-MM-DD` (invariant 4: never read from the clock). */
  businessDate: string;
  /** The business's ISO currency, used when an amount has no mark; must be in the pack's currency table. */
  currency: string;
  sourceId?: string | null;
  job?: { queue: string; msgId: number } | null;
}

export function withReview(reasons: TextReviewReason[]): { needs_review: boolean; review_reasons: TextReviewReason[] } {
  const unique = [...new Set(reasons)];
  return { needs_review: unique.length > 0, review_reasons: unique };
}
