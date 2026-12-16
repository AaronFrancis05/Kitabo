// Confidence formula v1 (ai-pipeline.md §7, ADR-0010). Pure: integer basis points from code-checked
// signals only, so a result is reproducible (invariant 7). The model can lower a score (an invalid choice,
// instructions_seen) and never raise it. Weights are currency-free data in confidence/v1.json; amount
// thresholds are the country pack's dated review policy (invariant 14).
import { isReversed, type Direction, type Kind } from "@kitabo/domain";
import { z } from "zod";
import v1Json from "../../confidence/v1.json" with { type: "json" };
import type { ReviewPolicy } from "./pack.ts";

export type CategorySource = "own_account" | "business_rule" | "country_rule" | "model" | "default";
export const CATEGORY_SOURCES = ["own_account", "business_rule", "country_rule", "model", "default"] as const satisfies readonly CategorySource[];

const bp = z.int().min(-10_000).max(10_000);
const weightsSchema = z.strictObject({
  formula_version: z.string().regex(/^v\d+$/),
  source: z.string().min(1),
  review_below_bp: z.int().min(1).max(10_000),
  extract: z.strictObject({
    base_by_extractor: z.record(z.string().regex(/^[a-z0-9_]{1,40}$/), z.int().min(0).max(10_000)),
    balance_reconciled: bp,
    amount_text_agrees: bp,
    receipt_total_matches_lines: bp,
    external_ref_present: bp,
    efris_fdn_format_ok: bp,
    legibility_poor: bp,
  }),
  class: z.strictObject({
    base_by_source: z.strictObject({ own_account: bp, business_rule: bp, country_rule: bp, model: bp, default: bp }),
    history_agrees: bp,
    reversed_direction: bp,
  }),
});
export type ConfidenceWeights = z.infer<typeof weightsSchema>;

export class ConfidenceConfigError extends Error {
  override name = "ConfidenceConfigError";
}

export function validateConfidenceWeights(raw: unknown): ConfidenceWeights {
  const parsed = weightsSchema.safeParse(raw);
  if (!parsed.success) throw new ConfidenceConfigError(`bad confidence weights: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  return parsed.data;
}

/** The shipped formula (aip §7.2 starting values). */
export const CONFIDENCE_V1: ConfidenceWeights = validateConfidenceWeights(v1Json);

/** Kinds that go to review the first time a business has one (domain.md §5, aip §7.3). */
export const UNSEEN_REVIEW_KINDS = ["drawing", "capital_in", "loan_in", "loan_repayment"] as const satisfies readonly Kind[];

/**
 * What the caller (B20) knows from the business's confirmed rows. B15 never queries the DB (plan decision 3).
 * `counterparties` is keyed by the caller's counterparty key (the phone hash or the counterparty id).
 */
export interface CategoriseHistory {
  counterparties: Readonly<Record<string, { confirmed_count: number; last_two_category_codes: readonly string[] }>>;
  /** Kinds the business has at least one confirmed row of. */
  seen_kinds: readonly Kind[];
  /** The 90-day p95 amount per kind, in the policy's currency. */
  p95_90d_minor_by_kind: Partial<Record<Kind, bigint>>;
}
export const EMPTY_HISTORY: CategoriseHistory = { counterparties: {}, seen_kinds: [], p95_90d_minor_by_kind: {} };

/** Extraction signals, each checked by code (aip §7.2). Receipt ones stay false until B14. */
export interface ExtractSignals {
  balance_reconciled: boolean;
  amount_text_agrees: boolean;
  /** Present and unique for the account (the caller checks uniqueness). */
  external_ref_present: boolean;
  receipt_total_matches_lines: boolean;
  efris_fdn_format_ok: boolean;
  legibility_poor: boolean;
}
export const NO_EXTRACT_SIGNALS: ExtractSignals = {
  balance_reconciled: false, amount_text_agrees: false, external_ref_present: false,
  receipt_total_matches_lines: false, efris_fdn_format_ok: false, legibility_poor: false,
};

/** Named hard rules (aip §7.3). An extractor's own review reason is kept as `extractor:<reason>`. */
export type HardRule =
  | "new_counterparty_large"
  | "reversed_direction"
  | "unseen_kind"
  | "reconciliation_failed"
  | "amount_disagrees"
  | "instructions_seen"
  | "amount_out_of_bounds"
  | "date_out_of_bounds"
  | "big_and_odd"
  | "multiple_duplicates"
  | "ref_conflict"
  | "model_choice_invalid"
  | "model_failed"
  | "currency_unknown"
  | `extractor:${string}`;

export interface ConfidenceInput {
  /** `id@version` (invariant 5). An unknown id throws: a new extractor needs a weight first. */
  extractor_version: string;
  amount_minor: bigint | null;
  currency: string | null;
  direction: Direction;
  counterparty_key: string | null;
  signals: ExtractSignals;
  /** Facts the caller or extractor established; each forces review. */
  flags: {
    reconciliation_failed: boolean;
    amount_disagrees: boolean;
    instructions_seen: boolean;
    date_out_of_bounds: boolean;
    /** From B16: more than one fuzzy duplicate candidate. */
    multiple_duplicates: boolean;
    /** From B16 (ADR-0017): the provider ID is already stored with a different amount or currency. */
    ref_conflict: boolean;
  };
  /** The extractor's own review reasons: never lost (an extractor's needs_review stays in review). */
  review_reasons: readonly string[];
  classification: {
    kind: Kind;
    category_code: string;
    category_source: CategorySource;
    /** Hard rules the categoriser raised (`model_choice_invalid`, `model_failed`). */
    hard_rules: readonly HardRule[];
  };
}

export interface ConfidenceResult {
  confidence_bp: number;
  extract_bp: number;
  class_bp: number;
  status: "confirmed" | "needs_review";
  /** The weaker part to ask the owner about ("Is the amount right?" / "Is this Stock or Expense?"); null when confirmed. */
  ask_about: "extract" | "class" | null;
  hard_rules: HardRule[];
  /** The signals that scored, by name, for `confidence_signals` (invariant 5). */
  signals: string[];
  category_source: CategorySource;
  formula_version: string;
}

const clamp = (n: number) => Math.min(10_000, Math.max(0, n));

export function extractorId(extractorVersion: string): string {
  const at = extractorVersion.indexOf("@");
  return at === -1 ? extractorVersion : extractorVersion.slice(0, at);
}

/** confidence_bp = min(extract_bp, class_bp); needs_review below the threshold or when any hard rule fires (aip §7.1). */
export function scoreConfidence(
  input: ConfidenceInput,
  history: CategoriseHistory,
  policy: ReviewPolicy,
  weights: ConfidenceWeights = CONFIDENCE_V1,
): ConfidenceResult {
  const signals: string[] = [];
  const hard = new Set<HardRule>();
  const w = weights.extract;
  const { kind, category_code, category_source } = input.classification;

  // ---- extract_bp
  const id = extractorId(input.extractor_version);
  if (!Object.hasOwn(w.base_by_extractor, id)) throw new ConfidenceConfigError(`no base weight for extractor ${id}`);
  let extract = w.base_by_extractor[id]!;
  const add = (on: boolean, name: keyof ExtractSignals) => {
    if (on) { extract += w[name]; signals.push(name); }
  };
  add(input.signals.balance_reconciled && !input.flags.reconciliation_failed, "balance_reconciled");
  add(input.signals.amount_text_agrees && !input.flags.amount_disagrees, "amount_text_agrees");
  add(input.signals.external_ref_present, "external_ref_present");
  add(input.signals.receipt_total_matches_lines, "receipt_total_matches_lines");
  add(input.signals.efris_fdn_format_ok, "efris_fdn_format_ok");
  add(input.signals.legibility_poor, "legibility_poor");

  // ---- class_bp
  const c = weights.class;
  let cls = c.base_by_source[category_source];
  const key = input.counterparty_key;
  const cp = key !== null && Object.hasOwn(history.counterparties, key) ? history.counterparties[key]! : null;
  const last = cp?.last_two_category_codes ?? [];
  if (last.length >= 2 && last.slice(0, 2).every((x) => x === category_code)) {
    cls += c.history_agrees;
    signals.push("history_agrees");
  }
  const reversed = isReversed(kind, input.direction);
  if (reversed) {
    cls += c.reversed_direction;
    signals.push("reversed_direction");
    hard.add("reversed_direction");
  }

  // ---- hard rules (aip §7.3)
  for (const r of input.review_reasons) hard.add(r === "reconciliation_failed" ? "reconciliation_failed" : `extractor:${r}`);
  for (const r of input.classification.hard_rules) hard.add(r);
  if (input.flags.reconciliation_failed) hard.add("reconciliation_failed");
  if (input.flags.amount_disagrees) hard.add("amount_disagrees");
  if (input.flags.instructions_seen) hard.add("instructions_seen");
  if (input.flags.date_out_of_bounds) hard.add("date_out_of_bounds");
  if (input.flags.multiple_duplicates) hard.add("multiple_duplicates");
  if (input.flags.ref_conflict) hard.add("ref_conflict");
  if ((UNSEEN_REVIEW_KINDS as readonly Kind[]).includes(kind) && !history.seen_kinds.includes(kind)) hard.add("unseen_kind");

  const amount = input.amount_minor;
  if (input.currency === null) hard.add("currency_unknown");
  if (amount === null || amount < 1n) {
    hard.add("amount_out_of_bounds");
  } else if (input.currency !== policy.currency) {
    // The thresholds are in the pack's currency; another currency is reviewed (conservative, B15 plan).
    hard.add("new_counterparty_large");
    hard.add("big_and_odd");
  } else {
    if (amount > policy.sanityCeilingMinor) hard.add("amount_out_of_bounds");
    if ((cp === null || cp.confirmed_count === 0) && amount > policy.newCounterpartyReviewAboveMinor) hard.add("new_counterparty_large");
    const p95 = history.p95_90d_minor_by_kind[kind];
    const scaled = p95 === undefined ? 0n : p95 * policy.bigAndOddMultiple;
    const limit = scaled > policy.bigAndOddFloorMinor ? scaled : policy.bigAndOddFloorMinor;
    if (amount > limit) hard.add("big_and_odd");
  }

  const extract_bp = clamp(extract);
  const class_bp = clamp(cls);
  const confidence_bp = Math.min(extract_bp, class_bp);
  const hard_rules = [...hard];
  const review = confidence_bp < weights.review_below_bp || hard_rules.length > 0;
  return {
    confidence_bp,
    extract_bp,
    class_bp,
    status: review ? "needs_review" : "confirmed",
    ask_about: review ? (extract_bp <= class_bp ? "extract" : "class") : null,
    hard_rules,
    signals,
    category_source,
    formula_version: weights.formula_version,
  };
}
