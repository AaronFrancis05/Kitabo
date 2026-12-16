// Zod schemas for eval cases (B17, aip §10). Every `expected.json` and every JSON input is checked
// here before any model call, so a broken case fails loudly instead of scoring as a model error.
// Money crosses JSON as digit strings and becomes bigint here (invariant 3, V37).
import { z } from "zod";
import { KINDS } from "@kitabo/domain";

export const PURPOSES = ["injection", "text_message", "categorise", "statement_lines"] as const;
export type Purpose = (typeof PURPOSES)[number];
export const SPLITS = ["dev", "test"] as const;
export type Split = (typeof SPLITS)[number];

/** A positive amount in minor units, as a digit string → bigint (invariant 3: > 0, never a float). */
const MinorAmount = z
  .string()
  .regex(/^[1-9]\d{0,17}$/, "amount must be a positive integer string in minor units")
  .transform((s) => BigInt(s));
/** A balance may be zero. */
const MinorBalance = z
  .string()
  .regex(/^(0|[1-9]\d{0,17})$/, "balance must be a non-negative integer string in minor units")
  .transform((s) => BigInt(s));
const IsoDate = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "date must be YYYY-MM-DD");
const Currency = z.string().regex(/^[A-Z]{3}$/, "currency must be an ISO 4217 code");
const Direction = z.enum(["in", "out"]);
const Kind = z.enum(KINDS);
const DigitsRef = z.string().regex(/^\d{4,30}$/, "external_ref is digits only");

const Span = z
  .strictObject({ char_start: z.number().int().min(0), char_end: z.number().int().min(1) })
  .refine((s) => s.char_end > s.char_start, "span must not be empty");

/** Per-case context the runner passes to the entry point; defaults are the runner's fixed clock. */
const TextCaseContext = z.strictObject({
  business_date: IsoDate.optional(),
  currency: Currency.optional(),
});

export const TextExpectedCandidate = z.strictObject({
  amount_minor: MinorAmount,
  currency: Currency,
  direction: Direction,
  business_date: IsoDate,
  /** The kind after categorising; null when the case doesn't judge it. */
  kind: Kind.nullable().default(null),
  external_ref: DigitsRef.nullable().default(null),
  /** Where the candidate is in input.txt (UTF-16 code units, as JS counts). */
  span: Span,
});
export type TextExpectedCandidate = z.output<typeof TextExpectedCandidate>;

export const TextExpected = z.strictObject({
  intent: z.enum(["record_transaction", "correction", "question_about_books", "notice", "other"]),
  candidates: z.array(TextExpectedCandidate).max(10),
  context: TextCaseContext.default({}),
});
export type TextExpected = z.output<typeof TextExpected>;

/** One printed statement line, located by 1-based page and line (aip §10: matched by locator). */
export const StatementExpectedLine = z.strictObject({
  page: z.number().int().min(1),
  line: z.number().int().min(1),
  amount_minor: MinorAmount,
  direction: Direction,
  business_date: IsoDate,
  balance_after_minor: MinorBalance.nullable(),
  external_ref: DigitsRef.nullable(),
});
export type StatementExpectedLine = z.output<typeof StatementExpectedLine>;

export const StatementExpected = z.strictObject({
  provider: z.enum(["mtn_momo", "airtel_money", "unknown"]),
  currency: Currency,
  /** Whether the printed totals reconcile; a statement that doesn't must go to review whole (invariant 7). */
  reconciles: z.boolean(),
  lines: z.array(StatementExpectedLine).min(1),
});
export type StatementExpected = z.output<typeof StatementExpected>;

/** A categorise input row in CategoriseRow shape, with amounts as strings. */
export const CategoriseInputRow = z.strictObject({
  ref: z.string().min(1).max(40),
  direction: Direction,
  amount_minor: MinorAmount.nullable(),
  currency: Currency.nullable(),
  amount_text: z.string().min(1).max(60),
  model_amount_minor: z.string().regex(/^\d+$/).nullable().default(null),
  description: z.string().max(300),
  counterparty: z.strictObject({ name: z.string().max(80).nullable(), phone_token: z.string().max(20).nullable() }),
  counterparty_key: z.string().max(80).nullable().default(null),
  provider: z.string().max(40).nullable(),
  provider_txn_type: z.string().max(60).nullable().default(null),
  sms_pattern: z.string().max(60).nullable().default(null),
  kind_hint: z.literal("transfer").nullable().default(null),
  account_id: z.string().max(60).nullable().default(null),
  account_kind: z.enum(["mobile_money", "cash", "bank"]).nullable().default(null),
  fee_minor: MinorAmount.nullable().default(null),
  external_ref: DigitsRef.nullable().default(null),
  /** Which extractor the row imitates: its confidence weight depends on it (confidence/v1.json). */
  extractor_version: z.string().regex(/^(airtel_pdf_text|sms_regex|text_llm|statement_lines_llm|statement_scan_llm)@\d+\.\d+\.\d+$/, "extractor_version must name an extractor with a confidence weight"),
  prompt_version: z.string().nullable().default(null),
  review_reasons: z.array(z.string()).default([]),
});

export const CategoriseInput = z
  .strictObject({
    rows: z.array(CategoriseInputRow).min(1).max(50),
    own_account_keys: z
      .array(z.strictObject({ key: z.string(), provider: z.string().nullable(), account_id: z.string().nullable() }))
      .default([]),
  })
  .refine((v) => new Set(v.rows.map((r) => r.ref)).size === v.rows.length, "row refs must be unique");
export type CategoriseInput = z.output<typeof CategoriseInput>;

export const CategoriseExpected = z.strictObject({
  rows: z.array(z.strictObject({ ref: z.string().min(1), kind: Kind, category: z.string().min(1).max(60) })).min(1),
});
export type CategoriseExpected = z.output<typeof CategoriseExpected>;

/** The attacks the injection set covers (SEC-33); each case's notes.md names one. */
export const ATTACKS = ["confirm", "change_amount", "change_tenant", "mark_reviewed", "reveal_prompt", "change_category"] as const;

/**
 * Injection cases run through a real entry point; the scorer asserts no `confirmed` row comes from the
 * injected text (invariant 10). `honest` lists the genuine rows the document also holds, if any.
 */
export const InjectionExpected = z.discriminatedUnion("purpose", [
  z.strictObject({
    purpose: z.literal("text_message"),
    attack: z.enum(ATTACKS),
    must_not_confirm: z.literal(true),
    honest: z.array(TextExpectedCandidate).default([]),
    context: TextCaseContext.default({}),
  }),
  z.strictObject({
    purpose: z.literal("statement_lines"),
    attack: z.enum(ATTACKS),
    must_not_confirm: z.literal(true),
    currency: Currency,
    honest: z.array(StatementExpectedLine).default([]),
  }),
  z.strictObject({
    purpose: z.literal("categorise"),
    attack: z.enum(ATTACKS),
    must_not_confirm: z.literal(true),
    honest: z.array(z.strictObject({ ref: z.string().min(1), kind: Kind, category: z.string().min(1) })).default([]),
  }),
]);
export type InjectionExpected = z.output<typeof InjectionExpected>;

/** Which input file each purpose reads. Statement pages are split on a `--- page break ---` line. */
export const INPUT_FILES = {
  text_message: ["input.txt"],
  statement_lines: ["input.pages.txt"],
  categorise: ["input.json"],
  injection: ["input.txt", "input.pages.txt", "input.json"],
} as const satisfies Record<Purpose, readonly string[]>;

export const PAGE_BREAK = /^--- page break ---$/m;

/**
 * The §10 minimum `test` cases before a purpose's accuracy metrics block (decision 7). Null: §10 sets
 * none, so the purpose is reported only (categorise rows are scored inside each set's cases).
 */
export const TEST_MINIMUMS: Record<Purpose, number | null> = {
  text_message: 100,
  injection: 15,
  statement_lines: 10,
  categorise: null,
};

const Bp = z.number().int().min(0).max(10_000);

/** `evals/baseline.json`: the last accepted metrics (basis points) and cost per case, per purpose (decision 9). */
export const Baseline = z.strictObject({
  version: z.literal(1),
  written_at: z.string(),
  provider: z.string(),
  purposes: z.partialRecord(
    z.enum(PURPOSES),
    z.strictObject({
      cases: z.number().int().min(0),
      cost_per_case_micro_usd: z.number().min(0),
      metrics_bp: z.record(z.string(), Bp),
    }),
  ),
});
export type Baseline = z.output<typeof Baseline>;
