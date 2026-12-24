// Country rules as dated, sourced data (invariant 14, ADR-0008 §2).
// This package holds data only: it may import types from @kitabo/domain and nothing else internal (ADR-0001).
// Callers validate before use: validateTaxRules(ugTax) from @kitabo/domain.
import type { NumberWords, RawTaxRuleSet } from "@kitabo/domain";
import currencies from "../currencies.json" with { type: "json" };
import ugCategoriesJson from "../ug/categories.json" with { type: "json" };
import ugCategoryRulesJson from "../ug/category-rules.json" with { type: "json" };
import ugMsisdnJson from "../ug/msisdn.json" with { type: "json" };
import ugNumberWordsJson from "../ug/number-words.json" with { type: "json" };
import ugQuestionsJson from "../ug/questions.json" with { type: "json" };
import ugRetentionJson from "../ug/retention.json" with { type: "json" };
import ugReviewPolicyJson from "../ug/review-policy.json" with { type: "json" };
import ugSmsPatternsJson from "../ug/sms-patterns.json" with { type: "json" };
import ugTaxJson from "../ug/tax.json" with { type: "json" };
import ugWhatsAppTemplatesJson from "../ug/whatsapp-templates.json" with { type: "json" };

export type CurrencyEntry = { code: string; exponent: number; source: string; checked: string };

/** A mobile-number pattern for phone tokenisation (ADR-0012 §5, aip §5.4). `pattern` is a JS regex source, used with the "g" flag. */
export type MsisdnRule = {
  country_code: string;
  pattern: string;
  /** For voice transcripts, where a number read out in groups can carry commas or dots ("0772, 123, 456"). */
  spoken_pattern: string;
  source: string;
  checked: string;
  verified: boolean;
};

/**
 * One forwarded-SMS transaction pattern (aip §4.3, B13). `regex` is a JS regex source anchored `^…$`, with
 * named groups `amount` and `currency` (required), and optionally `external_ref`, `counterparty`, `phone`,
 * `fee`, `balance` and `occurred` (which needs `occurred_format`). Raw data: packages/ai validates it.
 */
export type SmsPattern = {
  id: string;
  provider: string;
  regex: string;
  direction: "in" | "out";
  /** "transfer" when the SMS is one leg of a move between the owner's own accounts (invariant 6); B15/B16 use it. */
  kind_hint: "transfer" | null;
  occurred_format: SmsOccurredFormat | null;
  /**
   * True when samples show the printed time equals the phone's arrival time (V76). False (AirtelCard, Q37,
   * or not yet seen) makes a printed time within 1 hour of midnight flag the day for review.
   */
  clock_trusted: boolean;
  source: string;
  checked: string;
  verified: boolean;
};
/** A forwarded SMS where no money moved (a reminder, limit change, advert or failed payment). Anchored; no groups. */
export type SmsNotice = {
  id: string;
  provider: string;
  regex: string;
  reason: SmsNoticeReason;
  source: string;
  checked: string;
  verified: boolean;
};
/** Printed SMS date layouts: AirtelCard `14-12-2026 10:05`, MTN `2026-11-19 09:14:58`, Airtel `10-December-2026 21:25`. */
export type SmsOccurredFormat = "DD-MM-YYYY HH:mm" | "YYYY-MM-DD HH:mm:ss" | "DD-MMMM-YYYY HH:mm";
export type SmsNoticeReason = "loan_reminder" | "loan_notice" | "limit_change" | "advert" | "failed_payment";
export type SmsPatternSet = { checked: string; source: string; patterns: SmsPattern[]; notices: SmsNotice[] };

export { currencies };
/** Uganda presumptive-tax rule sets (domain.md §12), raw JSON numbers. */
export const ugTax: readonly RawTaxRuleSet[] = ugTaxJson as RawTaxRuleSet[];
/** Uganda mobile numbers; the broad assumed shape until Q34 is answered. */
export const ugMsisdn: MsisdnRule = ugMsisdnJson;
/** Uganda forwarded-SMS patterns and notices (V75, V76; agent cash-out, MTN sent to a person and Airtel from a bank still open, Q35). Unvalidated: use validateSmsPatterns from @kitabo/ai. */
export const ugSmsPatterns: unknown = ugSmsPatternsJson;
/** Uganda starter categories, per-direction defaults and the fee category (B15 decision 1; Luganda names Q38). Unvalidated: use validateCategoryPack from @kitabo/ai. */
export const ugCategories: unknown = ugCategoriesJson;
/** Uganda country categorisation rules (aip §6 step 2, B15). Unvalidated: use validateCategoryRules from @kitabo/ai. */
export const ugCategoryRules: unknown = ugCategoryRulesJson;
/** Uganda review thresholds (aip §7.3), minor units as strings. Unvalidated: use validateReviewPolicy from @kitabo/ai. */
export const ugReviewPolicy: unknown = ugReviewPolicyJson;

/** How long raw uploads are kept after extraction (B20 D3, Q16). `raw_upload_days` is whole days. */
export type RetentionPolicy = { effective_from: string; checked: string; source: string; raw_upload_days: number };
/** Uganda raw-upload retention (B20 D3): sets sources.retention_delete_after; the purge job comes later. */
export const ugRetention: RetentionPolicy = ugRetentionJson;
/** Luganda number words for spoken amounts (B22, Q36). `verified` stays false until a native speaker has checked every word. */
export const ugNumberWords: NumberWords = ugNumberWordsJson;
/** Phrases owners use to ask about their books (B31, Q102). Unvalidated: use validateQuestionPack in apps/api (system/questions/match.ts). */
export const ugQuestions: unknown = ugQuestionsJson;
/** WhatsApp message templates (B24 D11, ADR-0050). Unvalidated: use validateTemplates in apps/api (system/whatsapp/templates.ts). */
export const ugWhatsAppTemplates: unknown = ugWhatsAppTemplatesJson;
