// B15 step 9: end to end, pure. An INVENTED Airtel statement (real layout, made-up names, amounts and IDs) goes
// through the real airtelPdfText parser, INVENTED SMS through the real smsRegex, both through the adapters into
// categoriseRows (a fake model for the undecided rows) and then scoreConfidence, the way B20 will chain them.
// Airtel statements print no fee column (the debit includes the charge), so a statement withdrawal is a transfer
// with no fee row; the "transfer + fee" case comes from an SMS that prints its charge.
import { currencies, ugCategories, ugCategoryRules, ugMsisdn, ugReviewPolicy, ugSmsPatterns } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import type { Caps } from "../src/caps.ts";
import { fromStatementCandidate, fromTextCandidate } from "../src/categorise/adapters.ts";
import { categoriseRows } from "../src/categorise/categorise.ts";
import { CONFIDENCE_V1, NO_EXTRACT_SIGNALS, scoreConfidence, type CategoriseHistory, type ConfidenceResult } from "../src/categorise/confidence.ts";
import type { CategoriseModelDeps } from "../src/categorise/model.ts";
import { validateCategoryPack, validateCategoryRules, validateReviewPolicy } from "../src/categorise/pack.ts";
import type { CategoriseRow, Classification, RuleContext } from "../src/categorise/types.ts";
import { airtelPdfText } from "../src/extractors/airtel-pdf.ts";
import type { StatementExtraction } from "../src/extractors/statement-engine.ts";
import { smsRegex, validateSmsPatterns } from "../src/extractors/sms-regex.ts";
import { FakeLLM, fakeOk, type FakeStep } from "../src/fake-llm.ts";
import { PhoneTokeniser } from "../src/phone-tokens.ts";
import { ROUTES } from "../src/providers.ts";
import { airtelPages, type FixtureHeader, type FixtureRow } from "./airtel-fixtures.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

const smsPack = validateSmsPatterns(ugSmsPatterns);
const pack = validateCategoryPack(ugCategories);
const countryRules = validateCategoryRules(ugCategoryRules, pack, smsPack.patterns.map((p) => p.id));
const policy = validateReviewPolicy(ugReviewPolicy);
const CAPS: Caps = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n };
const { first } = ROUTES.anthropic;
const ctx: RuleContext = { categories: pack.categories, pack, countryRules, businessRules: [], ownAccountKeys: [] };
const call = { businessId: "00000000-0000-4000-8000-000000000001", customCategories: [], job: { queue: "ai_categorise", msgId: 9 } };

/** Out of 20,000 opening: −4,000, +2,500, −5,000, −3,000, −1,000 → 9,500. */
const ROWS: FixtureRow[] = [
  { date: "02/12/26", time: "10:03 AM", type: "Money Sent", detail: "to TEST SUPPLIER", id: "200000000001", amounts: [["--", "credit"], ["4,000", "debit"], ["16,000", "balance"]] },
  { date: "03/12/26", time: "11:15 AM", type: "Money Deposit", detail: "from TEST CUSTOMER", id: "200000000002", amounts: [["2,500", "credit"], ["--", "debit"], ["18,500", "balance"]] },
  { date: "04/12/26", time: "12:30 PM", type: "Money Withdrawn", detail: "from TEST AGENT", id: "200000000003", amounts: [["--", "credit"], ["5,000", "debit"], ["13,500", "balance"]] },
  { date: "05/12/26", time: "13:45 PM", type: "Money Sent", detail: "to AM Global Pay Collections", id: "200000000004", amounts: [["--", "credit"], ["3,000", "debit"], ["10,500", "balance"]] },
  { date: "06/12/26", time: "14:50 PM", type: "Money Sent", detail: "to Bundles Mobile APP", id: "200000000005", amounts: [["--", "credit"], ["1,000", "debit"], ["9,500", "balance"]] },
];
const HEADER: FixtureHeader = { totalOut: "13,000", totalIn: "2,500", opening: "20,000", closing: "9,500" };
/** The same statement with a printed total that doesn't add up. */
const BROKEN_HEADER: FixtureHeader = { ...HEADER, totalIn: "3,000" };

const SMS = {
  bundle: "PAID.TID 171234567801. UGX 2,000 to Data bundle Mobile App Charge UGX 0. Bal UGX 7,500. 08-December-2026 11:45",
  cardLoad: "PAID UGX 6,000 to AM Global Pay Charge UGX 150, TID 171234567802. Bal UGX 1,350 Date: 09-December-2026 10:00. https://bit.ly/AbC123",
  received: "RECEIVED. TID 171234567803. UGX 30,000 from 752123456, JOHN ROE. Bal UGX 31,350.",
};

/** The caller's counterparty keys (decision 12): the supplier is known, with two confirmed stock rows. */
const SUPPLIER_KEY = "cp_supplier";
const history: CategoriseHistory = {
  counterparties: { [SUPPLIER_KEY]: { confirmed_count: 4, last_two_category_codes: ["stock", "stock"] } },
  seen_kinds: [],
  p95_90d_minor_by_kind: {},
};

function statementRows(extraction: StatementExtraction): CategoriseRow[] {
  return extraction.candidates.map((c, i) =>
    fromStatementCandidate(c, {
      ref: `s${i + 1}`, provider: "airtel_money", currency: "UGX", account_kind: "mobile_money",
      counterparty_key: c.counterparty.name === "TEST SUPPLIER" ? SUPPLIER_KEY : null,
    }));
}
function smsRows(): CategoriseRow[] {
  const tokeniser = new PhoneTokeniser(ugMsisdn);
  return Object.entries(SMS).map(([name, text]) => {
    const m = smsRegex(text, smsPack.patterns, { currencies, businessDate: "2026-12-15", tokeniser });
    if (!m) throw new Error(`invented SMS ${name} matched no pattern`);
    return fromTextCandidate(m.candidates[0]!, { ref: `m_${name}`, sms_pattern: m.patternId, account_kind: "mobile_money", counterparty_key: name === "received" ? "cp_john" : null });
  });
}

/** What B20 will pass: statement signals from the parser's reconciliation, SMS signals from the message alone. */
function score(r: CategoriseRow, c: Classification, statement: StatementExtraction | null): ConfidenceResult {
  const reconciled = statement?.reconciliation?.ok === true;
  return scoreConfidence({
    extractor_version: r.extractor_version, amount_minor: r.amount_minor, currency: r.currency, direction: r.direction,
    counterparty_key: r.counterparty_key,
    signals: { ...NO_EXTRACT_SIGNALS, balance_reconciled: reconciled, external_ref_present: r.external_ref !== null },
    flags: {
      reconciliation_failed: statement !== null && !reconciled, amount_disagrees: false, instructions_seen: false,
      date_out_of_bounds: false, multiple_duplicates: false, ref_conflict: false,
    },
    review_reasons: r.review_reasons, classification: c,
  }, history, policy);
}

/** The model is asked only about the undecided rows, in order: the supplier, the customer deposit, the SMS receipt. */
const MODEL_ANSWER = {
  rows: [
    { ref: "r1", kind: "stock_purchase", category_code: "stock", alternatives: [] },
    // r2 (the unknown deposit) is left out: the row falls back to the default.
    { ref: "r3", kind: "sale", category_code: "sales", alternatives: [{ kind: "other_income", category_code: "other_income" }] },
  ],
  flags: { instructions_seen: false },
};

async function runAll(header: FixtureHeader, script: FakeStep[] = [fakeOk(first.model, MODEL_ANSWER)]) {
  const statement = airtelPdfText(airtelPages(header, ROWS), { currencyExponent: 0 });
  const sRows = statementRows(statement);
  const mRows = smsRows();
  const llm = new FakeLLM(script, "anthropic");
  const deps: CategoriseModelDeps = {
    llm, usage: new MemoryUsageStore(), caps: CAPS, log: memoryLog(), now: () => Date.parse("2026-12-15T09:00:00Z"), rand: () => 0.5,
    randomBytes: (k) => new Uint8Array(k).fill(0xb3),
  };
  const { results, stats } = await categoriseRows(deps, [...sRows, ...mRows], ctx, call);
  const byRef = new Map(results.map((x) => [x.ref, x.classification]));
  const out = (r: CategoriseRow, st: StatementExtraction | null) => {
    const c = byRef.get(r.ref)!;
    return { row: r, c, s: score(r, c, st) };
  };
  const rows: Record<string, ReturnType<typeof out>> = {};
  for (const r of sRows) rows[r.ref] = out(r, statement);
  for (const r of mRows) rows[r.ref] = out(r, null);
  return { statement, rows, stats, llm };
}

describe("a reconciled statement + SMS → classifications + confidence", () => {
  it("parses the invented inputs as expected (guards the fixture itself)", async () => {
    const { statement, rows } = await runAll(HEADER);
    expect(statement.reconciliation?.ok).toBe(true);
    expect(statement.candidates).toHaveLength(5);
    expect(rows["m_bundle"]!.row).toMatchObject({ sms_pattern: "airtel_money_paid", amount_minor: 2_000n, fee_minor: 0n });
    expect(rows["m_cardLoad"]!.row).toMatchObject({ sms_pattern: "airtel_money_card_load", kind_hint: "transfer", fee_minor: 150n });
    expect(rows["m_received"]!.row.counterparty.phone_token).toMatch(/^«P\d+»$/);
  });

  it("rules decide 5 of 8 rows; only the other 3 reach the model, in one call", async () => {
    const { stats, llm } = await runAll(HEADER);
    expect(stats).toMatchObject({ rows: 8, rule_decided: 5, model_rows: 3 });
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]!.user).not.toContain("TEST AGENT");
    expect(llm.requests[0]!.user).not.toContain("Bundles Mobile APP");
  });

  it("statement withdrawal → transfer to cash, no fee row (Airtel's debit includes the charge), confirmed", async () => {
    const { c, s } = (await runAll(HEADER)).rows["s3"]!;
    expect(c).toMatchObject({ kind: "transfer", category_code: "own_transfer", counter_account: "cash", fee: null, category_source: "country_rule", rule_id: "airtel_statement_withdrawn" });
    expect(s).toMatchObject({ status: "confirmed", extract_bp: 10_000, class_bp: 9_000, confidence_bp: 9_000, hard_rules: [], ask_about: null });
    expect(s.signals).toEqual(["balance_reconciled", "external_ref_present"]);
  });

  it("SMS card load with a charge → transfer + a separate fee row in mobile_money_charges (invariant 6)", async () => {
    const { c, s } = (await runAll(HEADER)).rows["m_cardLoad"]!;
    expect(c).toMatchObject({ kind: "transfer", counter_account: "mobile_money", rule_id: "card_move_out", fee: { kind: "fee", category_code: "mobile_money_charges" } });
    expect(s).toMatchObject({ status: "confirmed", extract_bp: 9_000, confidence_bp: 9_000 });
  });

  it("statement card load (AM Global Pay Collections) → transfer between own accounts", async () => {
    const { c, s } = (await runAll(HEADER)).rows["s4"]!;
    expect(c).toMatchObject({ kind: "transfer", rule_id: "airtel_statement_card_load", counter_account: "mobile_money", fee: null });
    expect(s.status).toBe("confirmed");
  });

  it("data bundles, on the statement and by SMS → expense / communication by the data_bundle rule", async () => {
    const { rows } = await runAll(HEADER);
    for (const ref of ["s5", "m_bundle"]) {
      expect(rows[ref]!.c).toMatchObject({ kind: "expense", category_code: "communication", category_source: "country_rule", rule_id: "data_bundle", fee: null });
      expect(rows[ref]!.s.status).toBe("confirmed");
    }
  });

  it("unknown money-in the model leaves out → default sale/sales + model_failed → review, asking about the category", async () => {
    const { c, s } = (await runAll(HEADER)).rows["s2"]!;
    expect(c).toMatchObject({ kind: "sale", category_code: "sales", category_source: "default", hard_rules: ["model_failed"] });
    expect(s).toMatchObject({ status: "needs_review", class_bp: CONFIDENCE_V1.class.base_by_source.default, ask_about: "class" });
    expect(s.hard_rules).toContain("model_failed");
  });

  it("the model's own guess of sales for an SMS receipt is still reviewed: model base 7,000 < 8,000", async () => {
    const { c, s } = (await runAll(HEADER)).rows["m_received"]!;
    expect(c).toMatchObject({ kind: "sale", category_code: "sales", category_source: "model", prompt_version: "categorise@1", alternatives: [{ kind: "other_income", category_code: "other_income" }] });
    expect(s).toMatchObject({ status: "needs_review", class_bp: 7_000, hard_rules: [], ask_about: "class" });
  });

  it("a model choice the owner's history agrees with is confirmed: 7,000 + 1,500", async () => {
    const { c, s } = (await runAll(HEADER)).rows["s1"]!;
    expect(c).toMatchObject({ kind: "stock_purchase", category_code: "stock", category_source: "model" });
    expect(s).toMatchObject({ status: "confirmed", class_bp: 8_500, confidence_bp: 8_500 });
    expect(s.signals).toContain("history_agrees");
  });

  it("every result carries extractor and prompt versions through (invariant 5)", async () => {
    const { rows } = await runAll(HEADER);
    expect(rows["s3"]!.row.extractor_version).toBe("airtel_pdf_text@1.0.0");
    expect(rows["m_bundle"]!.row.extractor_version).toBe("sms_regex@1.2.0");
    expect(rows["s3"]!.c.prompt_version).toBeNull();
    for (const { s } of Object.values(rows)) expect(s.formula_version).toBe(CONFIDENCE_V1.formula_version);
  });
});

describe("a statement that doesn't reconcile → every statement row in review (invariant 7)", () => {
  it("rule-decided rows too, with reconciliation_failed and the extraction named as the weak part", async () => {
    const { statement, rows } = await runAll(BROKEN_HEADER);
    expect(statement.reconciliation?.ok).toBe(false);
    for (const ref of ["s1", "s2", "s3", "s4", "s5"]) {
      expect(rows[ref]!.s.status, ref).toBe("needs_review");
      expect(rows[ref]!.s.hard_rules, ref).toContain("reconciliation_failed");
      expect(rows[ref]!.s.signals, ref).not.toContain("balance_reconciled");
    }
    // The withdrawal is still a transfer (the category is fine); it's the numbers that need a look.
    expect(rows["s3"]!.c).toMatchObject({ kind: "transfer", counter_account: "cash" });
    expect(rows["s3"]!.s).toMatchObject({ extract_bp: 9_000, class_bp: 9_000, ask_about: "extract" });
    // Even history agreement can't confirm a row from a broken statement.
    expect(rows["s1"]!.s.class_bp).toBe(8_500);
  });

  it("SMS rows in the same batch are not tainted by the statement", async () => {
    const { rows } = await runAll(BROKEN_HEADER);
    expect(rows["m_bundle"]!.s.status).toBe("confirmed");
    expect(rows["m_cardLoad"]!.s.status).toBe("confirmed");
  });
});
