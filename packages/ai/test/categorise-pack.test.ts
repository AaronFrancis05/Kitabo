// Validators for the categoriser's pack data (B15 step 1). The real Uganda files must pass, and each
// validator rejects at least one bad file. Rule text below is INVENTED.
import { KINDS } from "@kitabo/domain";
import { ugCategories, ugCategoryRules, ugReviewPolicy } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import {
  CATEGORY_CODE,
  CategoryPackError,
  compileRuleRegex,
  validateCategoryPack,
  validateCategoryRules,
  validateReviewPolicy,
} from "../src/categorise/pack.ts";

const clone = <T>(x: T): T => structuredClone(x);
const pack = validateCategoryPack(ugCategories);
type RawPack = { defaults: { in: { kind: string; category_code: string } }; fee_category_code: string; categories: Array<{ code: string; allowed_kinds: string[] }> };
type RawRules = { rules: Array<{ id: string; match: Record<string, unknown>; set: Record<string, unknown>; source: string }> };

describe("ug/categories.json", () => {
  it("validates; every code fits the DB check; every kind has a category", () => {
    expect(pack.categories).toHaveLength(22);
    for (const c of pack.categories) expect(c.code).toMatch(CATEGORY_CODE);
    for (const k of KINDS) expect(pack.categories.some((c) => c.allowed_kinds.includes(k))).toBe(true);
    expect(pack.defaults).toEqual({ in: { kind: "sale", category_code: "sales" }, out: { kind: "expense", category_code: "uncategorised" } });
    expect(pack.feeCategoryCode).toBe("mobile_money_charges");
  });
  it("gives seed_categories the shape it reads, with no Luganda names yet (Q38)", () => {
    expect(Object.keys(pack.seed[0]!).sort()).toEqual(["allowed_kinds", "code", "name_en", "name_lg"]);
    expect(pack.seed.every((c) => c.name_lg === null)).toBe(true);
  });
  it("rejects a duplicate code", () => {
    const bad = clone(ugCategories) as RawPack;
    bad.categories.push(clone(bad.categories[0]!));
    expect(() => validateCategoryPack(bad)).toThrow(/duplicate category code/);
  });
  it("rejects an unknown kind and a code the DB would refuse", () => {
    const k = clone(ugCategories) as RawPack;
    k.categories[0]!.allowed_kinds = ["gift"];
    expect(() => validateCategoryPack(k)).toThrow(CategoryPackError);
    const c = clone(ugCategories) as RawPack;
    c.categories[0]!.code = "Sales";
    expect(() => validateCategoryPack(c)).toThrow(CategoryPackError);
  });
  it("rejects a default that doesn't fit its direction, and a fee category that doesn't allow fee", () => {
    const d = clone(ugCategories) as RawPack;
    d.defaults.in = { kind: "expense", category_code: "sales" };
    expect(() => validateCategoryPack(d)).toThrow(/default for in/);
    const f = clone(ugCategories) as RawPack;
    f.fee_category_code = "rent";
    expect(() => validateCategoryPack(f)).toThrow(/fee category/);
  });
});

describe("ug/category-rules.json", () => {
  const rules = validateCategoryRules(ugCategoryRules, pack);
  it("validates; withdrawals and card loads are transfers with a counter account (invariant 6)", () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules.filter((x) => x.set.kind === "transfer")) expect(r.set.counter_account).not.toBeNull();
    expect(rules.find((r) => r.id === "airtel_statement_withdrawn")?.set).toMatchObject({ kind: "transfer", counter_account: "cash" });
  });
  it("matches invented text case-insensitively, anchored at the start", () => {
    const re = rules.find((r) => r.id === "data_bundle")!.counterparty!;
    expect(re.test("data bundle via app")).toBe(true);
    expect(re.test("TEST DATA BUNDLES SHOP")).toBe(false);
  });
  const withRule = (patch: (r: RawRules["rules"][number]) => void) => {
    const raw = clone(ugCategoryRules) as RawRules;
    patch(raw.rules[0]!);
    return () => validateCategoryRules(raw, pack);
  };
  it("rejects a category that doesn't allow the kind, or a kind the direction doesn't allow", () => {
    expect(withRule((r) => (r.set = { kind: "expense", category_code: "own_transfer", counter_account: null }))).toThrow(/not allowed/);
    expect(withRule((r) => { r.match.direction = "out"; r.set = { kind: "capital_in", category_code: "owner_capital", counter_account: null }; })).toThrow(/not allowed/);
    expect(withRule((r) => (r.set = { kind: "expense", category_code: "no_such_code", counter_account: null }))).toThrow(/not allowed/);
  });
  it("rejects a transfer without a counter account, a match on direction only, and a duplicate id", () => {
    expect(withRule((r) => (r.set.counter_account = null))).toThrow(/counter_account/);
    expect(withRule((r) => (r.match = { direction: "out" }))).toThrow(/direction only/);
    const dup = clone(ugCategoryRules) as RawRules;
    dup.rules.push(clone(dup.rules[0]!));
    expect(() => validateCategoryRules(dup, pack)).toThrow(/duplicate rule id/);
  });
  it("rejects unsafe regexes: unanchored, backreference, quantified group, too long, not compiling", () => {
    expect(() => compileRuleRegex("t", "Data")).toThrow(/start with \^/);
    expect(() => compileRuleRegex("t", "^(a)\\1")).toThrow(/backreference/);
    expect(() => compileRuleRegex("t", "^(?<x>a)\\k<x>")).toThrow(/backreference/);
    expect(() => compileRuleRegex("t", "^(a+)+$")).toThrow(/quantified group/);
    expect(() => compileRuleRegex("t", "^(?:ab){2,}")).toThrow(/quantified group/);
    expect(() => compileRuleRegex("t", `^${"a".repeat(200)}`)).toThrow(/longer/);
    expect(() => compileRuleRegex("t", "^(abc")).toThrow(/compile/);
    expect(withRule((r) => (r.match.description = "TEST.*"))).toThrow(/start with \^/);
  });
  it("keeps a top-level alternative anchored", () => {
    const re = compileRuleRegex("t", "^abc|xyz");
    expect(re.test("123 xyz")).toBe(false);
    expect(re.test("xyz 123")).toBe(true);
  });
});

describe("ug/review-policy.json", () => {
  const policy = validateReviewPolicy(ugReviewPolicy);
  it("validates to the aip §7.3 values, as bigint minor units", () => {
    expect(policy).toMatchObject({
      currency: "UGX",
      newCounterpartyReviewAboveMinor: 500_000n,
      sanityCeilingMinor: 1_000_000_000n,
      bigAndOddMultiple: 5n,
      bigAndOddFloorMinor: 500_000n,
    });
  });
  it("rejects numbers instead of strings, zero, and a ceiling below a threshold", () => {
    const base = ugReviewPolicy as Record<string, unknown>;
    expect(() => validateReviewPolicy({ ...base, sanity_ceiling_minor: 1000000000 })).toThrow(CategoryPackError);
    expect(() => validateReviewPolicy({ ...base, new_counterparty_review_above_minor: "0" })).toThrow(CategoryPackError);
    expect(() => validateReviewPolicy({ ...base, sanity_ceiling_minor: "400000" })).toThrow(/ceiling/);
  });
});

describe("rule fees and SMS pattern references (decision 14)", () => {
  const smsIds = ["mtn_momoadvance_used", "mtn_momoadvance_repaid"];
  it("the MoMoAdvance rule files its access fee as loan interest; other rules use the pack's fee category", () => {
    const rules = validateCategoryRules(ugCategoryRules, pack, smsIds.concat(["airtel_card_load"]));
    expect(rules.find((r) => r.id === "mtn_momoadvance_used")?.fee).toEqual({ kind: "expense", category_code: "loan_interest" });
    expect(rules.filter((r) => r.fee !== null).map((r) => r.id)).toEqual(["mtn_momoadvance_used"]);
  });
  it("rejects a fee choice the category doesn't allow, and an SMS pattern id that doesn't exist", () => {
    const raw = clone(ugCategoryRules) as RawRules;
    const mo = raw.rules.find((r) => r.id === "mtn_momoadvance_used")!;
    mo.set.fee = { kind: "fee", category_code: "loan_interest" };
    expect(() => validateCategoryRules(raw, pack)).toThrow(/fee fee\/loan_interest is not allowed/);
    expect(() => validateCategoryRules(ugCategoryRules, pack, ["something_else"])).toThrow(/unknown SMS pattern/);
  });
});
