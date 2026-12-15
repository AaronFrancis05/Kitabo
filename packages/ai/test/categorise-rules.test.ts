// Country-rule stage and adapters (B15 steps 4–5) on INVENTED rows of the same shape as the samples.
import { ugCategories, ugCategoryRules } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { fromStatementCandidate, fromTextCandidate } from "../src/categorise/adapters.ts";
import { validateCategoryPack, validateCategoryRules } from "../src/categorise/pack.ts";
import {
  countUnusableBusinessRules, decideByRules, defaultClassification, emptyRuleStats, matchCountryRule, matchOwnAccount, orderBusinessRules, RULE_TEXT_MAX,
} from "../src/categorise/rules.ts";
import type { BusinessRule, CategoriseRow, RuleContext } from "../src/categorise/types.ts";
import { CATEGORY_SOURCES, CONFIDENCE_V1 } from "../src/categorise/confidence.ts";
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

// ------------------------------------------------------------------ step 5: stages, fee, default

const ctx = (over: Partial<RuleContext> = {}): RuleContext => ({
  categories: pack.categories, pack, countryRules: rules, businessRules: [], ownAccountKeys: [], ...over,
});
const brule = (over: Partial<BusinessRule> & Pick<BusinessRule, "match">): BusinessRule => ({
  id: "b1", priority: 1, set_kind: "stock_purchase", set_category_code: "stock", ...over,
});
const decide = (row: CategoriseRow, c: RuleContext = ctx()) => {
  const stats = emptyRuleStats();
  return { c: decideByRules(row, { ...c, businessRules: orderBusinessRules(c.businessRules) }, stats), stats };
};
const OWN = { key: "h-own", provider: "mtn_momo", account_id: null };

describe("own_account stage (decision 13)", () => {
  it("a counterparty that is the owner's other wallet → transfer / own_transfer to mobile_money, before every rule", () => {
    const row = fromStatementCandidate(stmt({ provider_txn_type: "Money Withdrawn" }), { ref: "r", provider: "airtel_money", currency: "UGX", counterparty_key: "h-own" });
    const { c } = decide(row, ctx({ ownAccountKeys: [OWN], businessRules: [brule({ match: { counterparty_hash: "h-own" } })] }));
    expect(c).toMatchObject({ kind: "transfer", category_code: "own_transfer", category_source: "own_account", counter_account: "mobile_money", rule_id: null });
  });
  it("needs a key, and a different provider or account from the row's own", () => {
    const base = { ref: "r", provider: "mtn_momo", currency: "UGX", counterparty_key: "h-own" };
    expect(matchOwnAccount(fromStatementCandidate(stmt({}), base), [OWN])).toBeNull();
    expect(matchOwnAccount(fromStatementCandidate(stmt({}), { ...base, account_id: "a1" }), [{ ...OWN, account_id: "a2" }])).not.toBeNull();
    expect(matchOwnAccount(fromStatementCandidate(stmt({}), { ...base, account_id: "a1" }), [{ ...OWN, account_id: "a1" }])).toBeNull();
    expect(matchOwnAccount(fromStatementCandidate(stmt({}), { ...base, counterparty_key: null }), [OWN])).toBeNull();
    expect(matchOwnAccount(fromStatementCandidate(stmt({}), { ...base, provider: "airtel_money", counterparty_key: "h-other" }), [OWN])).toBeNull();
  });
  it("an archived own_transfer category is skipped and counted; the next stage decides", () => {
    const cats = pack.categories.map((x) => (x.code === "own_transfer" ? { ...x, archived: true } : x));
    const row = fromStatementCandidate(stmt({}), { ref: "r", provider: "airtel_money", currency: "UGX", counterparty_key: "h-own" });
    const { c, stats } = decide(row, ctx({ categories: cats, ownAccountKeys: [OWN] }));
    expect(c).toBeNull();
    expect(stats.own_account_choice_invalid).toBe(1);
  });
});

describe("business rule stage (domain §9, decision 8)", () => {
  const row = (over: Partial<StatementCandidate> = {}, key: string | null = "h-supplier") =>
    fromStatementCandidate(stmt(over), { ref: "r", provider: "airtel_money", currency: "UGX", account_id: "acc1", counterparty_key: key });

  it("matches on counterparty hash, before a country rule that also matches", () => {
    const bundles = { counterparty: { name: "DATA BUNDLES TEST", phone_token: null } };
    const r = brule({ match: { counterparty_hash: "h-supplier" }, set_kind: "expense", set_category_code: "communication" });
    expect(decide(row(bundles), ctx({ businessRules: [r] })).c).toMatchObject({ category_source: "business_rule", rule_id: "b1", category_code: "communication" });
    expect(decide(row(bundles, "h-else"), ctx({ businessRules: [r] })).c).toMatchObject({ category_source: "country_rule", rule_id: "data_bundle" });
  });
  it("every set field must match: provider_txn_type, account_id, direction, amount_range (inclusive, same currency)", () => {
    const m = (match: BusinessRule["match"], over: Partial<StatementCandidate> = {}) => decide(row(over), ctx({ businessRules: [brule({ match })] })).c?.rule_id ?? null;
    expect(m({ provider_txn_type: "Money Sent" })).toBe("b1");
    expect(m({ provider_txn_type: "Money Withdrawn" })).toBeNull();
    expect(m({ account_id: "acc1", direction: "out" })).toBe("b1");
    expect(m({ account_id: "acc2" })).toBeNull();
    expect(m({ direction: "in" })).toBeNull();
    expect(m({ amount_range: { currency: "UGX", min_minor: 5000n, max_minor: 5000n } })).toBe("b1");
    expect(m({ amount_range: { currency: "UGX", min_minor: 5001n, max_minor: null } })).toBeNull();
    expect(m({ amount_range: { currency: "UGX", min_minor: null, max_minor: 4999n } })).toBeNull();
    expect(m({ amount_range: { currency: "USD", min_minor: null, max_minor: null } })).toBeNull();
    expect(m({ amount_range: { currency: "UGX", min_minor: null, max_minor: null } }, { amount_minor: null })).toBeNull();
  });
  it("lowest priority first, ties by id", () => {
    const a = brule({ id: "z", priority: 2, match: { direction: "out" }, set_category_code: "stock" });
    const b = brule({ id: "y", priority: 1, match: { direction: "out" }, set_kind: "expense", set_category_code: "transport" });
    const c = brule({ id: "x", priority: 1, match: { direction: "out" }, set_kind: "expense", set_category_code: "rent" });
    expect(decide(row(), ctx({ businessRules: [a, b, c] })).c?.rule_id).toBe("x");
  });
  it("description_regex and empty-match rules never run, and are counted once per call", () => {
    const rx = brule({ id: "rx", match: { description_regex: "^.*", direction: "out" } });
    const empty = brule({ id: "e", match: {} });
    expect(decide(row(), ctx({ businessRules: [rx, empty], countryRules: [] })).c).toBeNull();
    const stats = emptyRuleStats();
    countUnusableBusinessRules([rx, empty, brule({ match: { direction: "out" } })], stats);
    expect(stats).toMatchObject({ business_rule_regex_skipped: 1, business_rule_empty_skipped: 1 });
  });
  it("a choice the business's list doesn't allow is skipped and counted (archived, unknown, kind or direction)", () => {
    const archived = pack.categories.map((x) => (x.code === "stock" ? { ...x, archived: true } : x));
    for (const [r, c] of [
      [brule({ match: { direction: "out" } }), ctx({ categories: archived })],
      [brule({ match: { direction: "out" }, set_category_code: "no_such_code" }), ctx()],
      [brule({ match: { direction: "out" }, set_kind: "sale", set_category_code: "stock" }), ctx()],
      [brule({ match: { direction: "out" }, set_kind: "capital_in", set_category_code: "owner_capital" }), ctx()],
    ] as const) {
      const { c: out, stats } = decide(row(), { ...c, businessRules: [r], countryRules: [] });
      expect(out).toBeNull();
      expect(stats.business_rule_choice_invalid).toBe(1);
    }
  });
});

describe("country rule stage through decideByRules", () => {
  it("withdrawal → transfer to cash, with the fee as mobile_money_charges", () => {
    const { c } = decide(s({ provider_txn_type: "Money Withdrawn", fee_minor: 700n }));
    expect(c).toMatchObject({ kind: "transfer", counter_account: "cash", category_source: "country_rule", fee: { kind: "fee", category_code: pack.feeCategoryCode } });
  });
  it("a rule's own fee choice wins (MoMoAdvance access fee → expense / loan_interest)", () => {
    const { c } = decide(t({ direction: "in", fee_minor: 300n }, "mtn_momoadvance_used"));
    expect(c?.fee).toEqual({ kind: "expense", category_code: "loan_interest" });
  });
  it("a rule fee the business archived falls back to the pack fee category", () => {
    const cats = pack.categories.map((x) => (x.code === "loan_interest" ? { ...x, archived: true } : x));
    const { c } = decide(t({ direction: "in", fee_minor: 300n }, "mtn_momoadvance_used"), ctx({ categories: cats }));
    expect(c?.fee).toEqual({ kind: "fee", category_code: pack.feeCategoryCode });
  });
  it("no fee, zero fee or unknown fee → no fee row", () => {
    for (const fee_minor of [0n, null]) expect(decide(s({ provider_txn_type: "Money Withdrawn", fee_minor })).c?.fee).toBeNull();
  });
  it("an archived rule category is skipped and counted", () => {
    const cats = pack.categories.map((x) => (x.code === "communication" ? { ...x, archived: true } : x));
    const { c, stats } = decide(s({ counterparty: { name: "DATA BUNDLES TEST", phone_token: null } }), ctx({ categories: cats }));
    expect(c).toBeNull();
    expect(stats.country_rule_choice_invalid).toBe(1);
  });
  it("an undecided row returns null (it goes to the model)", () => {
    expect(decide(s({ counterparty: { name: "TEST BETTING LTD", phone_token: null } })).c).toBeNull();
  });
});

describe("default stage", () => {
  it("sale/sales in, expense/uncategorised out, no counter account, fee still filed", () => {
    expect(defaultClassification(s({ direction: "in" }), ctx())).toMatchObject({ ...pack.defaults.in, category_source: "default", counter_account: null, fee: null, hard_rules: [] });
    expect(defaultClassification(s({ fee_minor: 500n }), ctx(), ["model_failed"])).toMatchObject({ ...pack.defaults.out, fee: { kind: "fee" }, hard_rules: ["model_failed"] });
  });
});

describe("own_account in the confidence formula", () => {
  it("is a category source with the business_rule base (decision 13)", () => {
    expect(CATEGORY_SOURCES).toContain("own_account");
    expect(CONFIDENCE_V1.class.base_by_source.own_account).toBe(CONFIDENCE_V1.class.base_by_source.business_rule);
  });
});
