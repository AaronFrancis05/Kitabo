// Country-rule stage and adapters (B15 steps 4–5) on INVENTED rows of the same shape as the samples.
import { ugCategories, ugCategoryRules } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { fromStatementCandidate, fromTextCandidate } from "../src/categorise/adapters.ts";
import { validateCategoryPack, validateCategoryRules } from "../src/categorise/pack.ts";
import { matchCountryRule, RULE_TEXT_MAX } from "../src/categorise/rules.ts";
import type { CategoriseRow } from "../src/categorise/types.ts";
import type { StatementCandidate } from "../src/extractors/statement-engine.ts";
import type { TextCandidate } from "../src/extractors/text-types.ts";

const pack = validateCategoryPack(ugCategories);
const rules = validateCategoryRules(ugCategoryRules, pack);

const stmt = (over: Partial<StatementCandidate>): StatementCandidate => ({
  occurred_text: "01/12/26 10:00 AM", occurred_local: "2026-12-01T10:00", amount_text: "5,000", amount_minor: 5000n, model_amount_minor: null,
  direction: "out", fee_text: null, fee_minor: 0n, balance_after_text: "1,000", balance_after_minor: 1000n, external_ref: "123456789012",
  provider_txn_type: "Money Sent", counterparty: { name: "TEST PERSON", phone_token: null }, description: "to TEST PERSON", efris_fdn: null,
  locator: { page: 1, line: 1 }, extractor_version: "airtel_pdf_text@1.0.0", prompt_version: null, needs_review: false, review_reasons: [], ...over,
});
const text = (over: Partial<TextCandidate>): TextCandidate => ({
  amount_text: "UGX 5,000", amount_minor: 5000n, currency: "UGX", model_amount_minor: null, direction: "in", occurred_text: null,
  business_date: "2026-12-01", date_source: "sms", time_known: false, counterparty: { name: null, phone_token: null }, description: "test sms",
  provider: "test_wallet", kind_hint: null, external_ref: "999", fee_text: null, fee_minor: null, balance_after_text: null, balance_after_minor: null,
  locator: null, extractor_version: "sms_regex@1.2.0", prompt_version: null, needs_review: false, review_reasons: [], ...over,
});
const s = (over: Partial<StatementCandidate>) => fromStatementCandidate(stmt(over), { ref: "r1", provider: "airtel_money", currency: "UGX" });
const t = (over: Partial<TextCandidate>, sms_pattern: string | null = null) => fromTextCandidate(text(over), { ref: "t1", sms_pattern });
const hit = (row: CategoriseRow) => matchCountryRule(row, rules)?.id ?? null;

describe("adapters", () => {
  it("carry versions, review reasons and the caller's context; never a raw phone", () => {
    const r = fromStatementCandidate(stmt({ review_reasons: ["balance_unparsed"] }), { ref: "x", provider: "airtel_money", currency: "UGX", account_id: "acc", account_kind: "mobile_money", counterparty_key: "h1" });
    expect(r).toMatchObject({ ref: "x", provider: "airtel_money", currency: "UGX", account_kind: "mobile_money", counterparty_key: "h1", extractor_version: "airtel_pdf_text@1.0.0", review_reasons: ["balance_unparsed"], sms_pattern: null });
    const m = t({ counterparty: { name: "TEST", phone_token: "«P1»" } }, "some_pattern");
    expect(m).toMatchObject({ sms_pattern: "some_pattern", provider_txn_type: null, counterparty: { phone_token: "«P1»" } });
  });
});

describe("country rules (invented rows)", () => {
  it("agent withdrawal on a statement → transfer to cash", () => {
    expect(hit(s({ provider_txn_type: "Money Withdrawn", counterparty: { name: "TEST AGENT", phone_token: null } }))).toBe("airtel_statement_withdrawn");
    expect(hit(s({ provider_txn_type: "Money Withdrawn", direction: "in" }))).toBeNull();
  });
  it("card loads and unloads on the statement, by counterparty and direction", () => {
    const am = { name: "AM Global Pay Collections", phone_token: null };
    expect(hit(s({ provider_txn_type: null, counterparty: am }))).toBe("airtel_statement_card_load");
    expect(hit(s({ provider_txn_type: null, counterparty: am, direction: "in" }))).toBe("airtel_statement_card_unload");
    expect(hit(fromStatementCandidate(stmt({ counterparty: am }), { ref: "r", provider: "mtn_momo", currency: "UGX" }))).toBeNull();
  });
  it("SMS legs marked kind_hint transfer, either direction", () => {
    expect(hit(t({ kind_hint: "transfer", direction: "in" }))).toBe("card_move_in");
    expect(hit(t({ kind_hint: "transfer", direction: "out" }))).toBe("card_move_out");
    expect(hit(t({ kind_hint: null, direction: "out" }))).toBeNull();
  });
  it("data bundle sellers, case-insensitive and anchored; never money in", () => {
    for (const name of ["Data bundle Test App", "DATA BUNDLES TEST", "bundles mobile app x"]) expect(hit(s({ counterparty: { name, phone_token: null } }))).toBe("data_bundle");
    expect(hit(s({ counterparty: { name: "TEST DATA BUNDLES", phone_token: null } }))).toBeNull();
    expect(hit(s({ counterparty: { name: "DATA BUNDLES TEST", phone_token: null }, direction: "in" }))).toBeNull();
    expect(hit(s({ counterparty: { name: null, phone_token: null } }))).toBeNull();
  });
  it("MoMoAdvance draw and repayment by SMS pattern id", () => {
    expect(hit(t({ direction: "in" }, "mtn_momoadvance_used"))).toBe("mtn_momoadvance_used");
    expect(hit(t({ direction: "out" }, "mtn_momoadvance_repaid"))).toBe("mtn_momoadvance_repaid");
    expect(hit(t({ direction: "out" }, "mtn_momoadvance_used"))).toBeNull();
  });
  it("a betting payment is not a country rule", () => {
    expect(hit(s({ counterparty: { name: "TEST BETTING LTD", phone_token: null } }))).toBeNull();
  });
  it("reads at most RULE_TEXT_MAX characters of the counterparty", () => {
    expect(hit(s({ counterparty: { name: `DATA BUNDLES ${"x".repeat(RULE_TEXT_MAX * 50)}`, phone_token: null } }))).toBe("data_bundle");
  });
});
