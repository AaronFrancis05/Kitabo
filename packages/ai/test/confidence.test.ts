// Confidence formula v1 (aip §7, B15 step 2): the three worked checks, each hard rule alone, and the
// 8000 bp boundary. Invariant 7: the score comes from code-checked signals only.
import { ugReviewPolicy } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import {
  CONFIDENCE_V1,
  ConfidenceConfigError,
  NO_EXTRACT_SIGNALS,
  scoreConfidence,
  validateConfidenceWeights,
  type CategoriseHistory,
  type ConfidenceInput,
  type ConfidenceWeights,
} from "../src/categorise/confidence.ts";
import { validateReviewPolicy } from "../src/categorise/pack.ts";

const policy = validateReviewPolicy(ugReviewPolicy);
const KEY = "cp_hash_1";
/** A business that knows the counterparty and has seen every kind, so no history rule fires by accident. */
const known: CategoriseHistory = {
  counterparties: { [KEY]: { confirmed_count: 3, last_two_category_codes: ["stock", "rent"] } },
  seen_kinds: ["drawing", "capital_in", "loan_in", "loan_repayment"],
  p95_90d_minor_by_kind: {},
};
const NO_FLAGS = { reconciliation_failed: false, amount_disagrees: false, instructions_seen: false, date_out_of_bounds: false, multiple_duplicates: false, ref_conflict: false };

function input(over: Partial<ConfidenceInput> = {}): ConfidenceInput {
  return {
    extractor_version: "airtel_pdf_text@1.0.0",
    amount_minor: 20_000n,
    currency: "UGX",
    direction: "out",
    counterparty_key: KEY,
    signals: { ...NO_EXTRACT_SIGNALS, balance_reconciled: true },
    flags: NO_FLAGS,
    review_reasons: [],
    classification: { kind: "expense", category_code: "rent", category_source: "business_rule", hard_rules: [] },
    ...over,
  };
}

describe("worked checks (aip §7.2)", () => {
  it("reconciled LLM-read statement line with a business rule: min(10,500→10,000, 9,500) = 9,500 → confirmed", () => {
    const r = scoreConfidence(input({
      extractor_version: "statement_lines_llm@1.0.0",
      signals: { ...NO_EXTRACT_SIGNALS, balance_reconciled: true, amount_text_agrees: true, external_ref_present: true },
    }), known, policy);
    expect(r).toMatchObject({ extract_bp: 10_000, class_bp: 9_500, confidence_bp: 9_500, status: "confirmed", ask_about: null, hard_rules: [] });
    expect(r.formula_version).toBe("v1");
  });
  it("model-read receipt that adds up, model category: min(8,000, 7,000) = 7,000 → asks about the category", () => {
    const r = scoreConfidence(input({
      extractor_version: "receipt_image_llm@1.0.0",
      signals: { ...NO_EXTRACT_SIGNALS, amount_text_agrees: true, receipt_total_matches_lines: true },
      classification: { kind: "stock_purchase", category_code: "stock", category_source: "model", hard_rules: [] },
      counterparty_key: "new_shop",
    }), { ...known, counterparties: { new_shop: { confirmed_count: 0, last_two_category_codes: [] } } }, policy);
    expect(r).toMatchObject({ extract_bp: 8_000, class_bp: 7_000, confidence_bp: 7_000, status: "needs_review", ask_about: "class" });
  });
  it("the same receipt after 2 confirmed rows from that shop: min(8,000, 8,500) = 8,000 → confirmed", () => {
    const r = scoreConfidence(input({
      extractor_version: "receipt_image_llm@1.0.0",
      signals: { ...NO_EXTRACT_SIGNALS, amount_text_agrees: true, receipt_total_matches_lines: true },
      classification: { kind: "stock_purchase", category_code: "stock", category_source: "model", hard_rules: [] },
      counterparty_key: "shop",
    }), { ...known, counterparties: { shop: { confirmed_count: 2, last_two_category_codes: ["stock", "stock"] } } }, policy);
    expect(r).toMatchObject({ extract_bp: 8_000, class_bp: 8_500, confidence_bp: 8_000, status: "confirmed" });
    expect(r.signals).toContain("history_agrees");
  });
});

describe("the 8000 bp boundary", () => {
  const at = (extractBase: number) => {
    const weights: ConfidenceWeights = structuredClone(CONFIDENCE_V1);
    weights.extract.base_by_extractor["airtel_pdf_text"] = extractBase;
    return scoreConfidence(input({ signals: NO_EXTRACT_SIGNALS }), known, policy, weights);
  };
  it("7,999 → needs_review, asking about the extraction", () => {
    expect(at(7_999)).toMatchObject({ confidence_bp: 7_999, status: "needs_review", ask_about: "extract", hard_rules: [] });
  });
  it("8,000 → confirmed", () => {
    expect(at(8_000)).toMatchObject({ confidence_bp: 8_000, status: "confirmed" });
  });
});

describe("each hard rule alone forces review over a high score", () => {
  const base = scoreConfidence(input(), known, policy);
  it("the baseline is confirmed with no hard rule", () => {
    expect(base).toMatchObject({ status: "confirmed", hard_rules: [], confidence_bp: 9_500 });
  });
  const cases: Array<[string, ConfidenceInput, CategoriseHistory?]> = [
    ["new_counterparty_large", input({ amount_minor: 500_001n, counterparty_key: null }), { ...known, p95_90d_minor_by_kind: { expense: 1_000_000n } }],
    ["reversed_direction", input({ direction: "in" })],
    ["unseen_kind", input({ classification: { kind: "drawing", category_code: "owner_drawings", category_source: "business_rule", hard_rules: [] } }), { ...known, seen_kinds: [] }],
    ["reconciliation_failed", input({ flags: { ...NO_FLAGS, reconciliation_failed: true } })],
    ["amount_disagrees", input({ flags: { ...NO_FLAGS, amount_disagrees: true } })],
    ["instructions_seen", input({ flags: { ...NO_FLAGS, instructions_seen: true } })],
    ["amount_out_of_bounds", input({ amount_minor: 1_000_000_001n }), { ...known, p95_90d_minor_by_kind: { expense: 1_000_000_000n } }],
    ["date_out_of_bounds", input({ flags: { ...NO_FLAGS, date_out_of_bounds: true } })],
    ["big_and_odd", input({ amount_minor: 500_001n }), { ...known, p95_90d_minor_by_kind: { expense: 100_000n } }],
    ["multiple_duplicates", input({ flags: { ...NO_FLAGS, multiple_duplicates: true } })],
    ["ref_conflict", input({ flags: { ...NO_FLAGS, ref_conflict: true } })],
    ["model_choice_invalid", input({ classification: { kind: "expense", category_code: "rent", category_source: "business_rule", hard_rules: ["model_choice_invalid"] } })],
    ["model_failed", input({ classification: { kind: "expense", category_code: "rent", category_source: "business_rule", hard_rules: ["model_failed"] } })],
    ["extractor:balance_unparsed", input({ review_reasons: ["balance_unparsed"] })],
  ];
  for (const [rule, inp, hist] of cases) {
    it(rule, () => {
      const r = scoreConfidence(inp, hist ?? known, policy);
      expect(r.status).toBe("needs_review");
      expect(r.hard_rules).toContain(rule);
      expect(r.hard_rules).toHaveLength(1);
    });
  }
  it("currency_unknown (with the out-of-currency thresholds)", () => {
    const r = scoreConfidence(input({ currency: null }), known, policy);
    expect(r.status).toBe("needs_review");
    expect(r.hard_rules).toContain("currency_unknown");
  });
  it("a statement review reason reconciliation_failed is kept under its own name", () => {
    expect(scoreConfidence(input({ review_reasons: ["reconciliation_failed"] }), known, policy).hard_rules).toEqual(["reconciliation_failed"]);
  });
});

describe("thresholds", () => {
  it("new counterparty at exactly UGX 500,000 is not flagged; a known one above it is not either", () => {
    expect(scoreConfidence(input({ amount_minor: 500_000n, counterparty_key: null }), known, policy).hard_rules).toEqual([]);
    expect(scoreConfidence(input({ amount_minor: 600_000n }), { ...known, p95_90d_minor_by_kind: { expense: 200_000n } }, policy).hard_rules).toEqual([]);
  });
  it("big and odd uses 5 × p95 when that is above the floor", () => {
    const h = { ...known, p95_90d_minor_by_kind: { expense: 200_000n } };
    expect(scoreConfidence(input({ amount_minor: 1_000_000n }), h, policy).hard_rules).toEqual([]);
    expect(scoreConfidence(input({ amount_minor: 1_000_001n }), h, policy).hard_rules).toEqual(["big_and_odd"]);
  });
  it("an amount in another currency is reviewed: the UGX thresholds don't apply", () => {
    const r = scoreConfidence(input({ currency: "USD", amount_minor: 100n }), known, policy);
    expect(r.hard_rules.sort()).toEqual(["big_and_odd", "new_counterparty_large"]);
  });
});

describe("class signals and config", () => {
  it("history agrees only when the last two confirmed rows both had this category", () => {
    const h = (codes: string[]) => ({ ...known, counterparties: { [KEY]: { confirmed_count: 2, last_two_category_codes: codes } } });
    const m = { kind: "expense", category_code: "rent", category_source: "model", hard_rules: [] } as const;
    expect(scoreConfidence(input({ classification: m }), h(["rent", "rent"]), policy).class_bp).toBe(8_500);
    expect(scoreConfidence(input({ classification: m }), h(["rent", "stock"]), policy).class_bp).toBe(7_000);
    expect(scoreConfidence(input({ classification: m }), h(["rent"]), policy).class_bp).toBe(7_000);
  });
  it("a reversed sale (refund) loses 3,000 and goes to review", () => {
    const r = scoreConfidence(input({ classification: { kind: "sale", category_code: "sales", category_source: "country_rule", hard_rules: [] } }), known, policy);
    expect(r).toMatchObject({ class_bp: 6_000, status: "needs_review", ask_about: "class" });
  });
  it("the default source scores 3,000 and legibility_poor lowers extraction, clamped at 0", () => {
    const d = scoreConfidence(input({ classification: { kind: "expense", category_code: "uncategorised", category_source: "default", hard_rules: [] } }), known, policy);
    expect(d.class_bp).toBe(3_000);
    const w: ConfidenceWeights = structuredClone(CONFIDENCE_V1);
    w.extract.legibility_poor = -10_000;
    expect(scoreConfidence(input({ signals: { ...NO_EXTRACT_SIGNALS, legibility_poor: true } }), known, policy, w).extract_bp).toBe(0);
  });
  it("an unknown extractor id throws, and a bad weights file is refused", () => {
    expect(() => scoreConfidence(input({ extractor_version: "mystery@1.0.0" }), known, policy)).toThrow(ConfidenceConfigError);
    expect(() => validateConfidenceWeights({ ...CONFIDENCE_V1, review_below_bp: 0.8 })).toThrow(ConfidenceConfigError);
  });
  it("the shipped weights are the aip §7.2 values", () => {
    expect(CONFIDENCE_V1.review_below_bp).toBe(8_000);
    expect(CONFIDENCE_V1.class.base_by_source).toEqual({ own_account: 9_500, business_rule: 9_500, country_rule: 9_000, model: 7_000, default: 3_000 });
    expect(CONFIDENCE_V1.extract.base_by_extractor).toMatchObject({ sms_regex: 8_500, text_llm: 6_500, statement_scan_llm: 5_000 });
  });
});
