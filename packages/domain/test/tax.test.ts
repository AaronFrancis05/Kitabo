// Mechanism tests with an inline rule fixture. The real ug/tax.json (and the §12 table) is
// tested in packages/country-packs/test/ug-tax.test.ts.
import { describe, expect, it } from "vitest";
import { parseBusinessDate as d } from "../src/dates.ts";
import { currencyCode, CurrencyMismatch, money } from "../src/money.ts";
import {
  estimateTax, pickRules, selectBand, TAX_LABEL, TaxRulesError, validateTaxRules, type RawTaxRuleSet, type TaxEstimate,
} from "../src/tax.ts";

const UGX = currencyCode("UGX");
const fixture = (over: Partial<RawTaxRuleSet> = {}): RawTaxRuleSet => ({
  regime: "presumptive", effective_from: "2026-07-01", source: "test", checked: "2026-12-14", verified: false,
  currency: "UGX", fiscal_year_start: "07-01", ceiling_minor: 300,
  with_records: [
    { over: 0, upto: 100, base: 0, rate_bp: 0 },
    { over: 100, upto: 200, base: 0, rate_bp: 1000 }, // 10%
    { over: 200, upto: 300, base: 10, rate_bp: 2000 }, // 20%
  ],
  without_records: [
    { over: 0, upto: 100, amount: 0 },
    { over: 100, upto: 200, amount: 15 },
    { over: 200, upto: 300, amount: 40 },
  ],
  ...over,
});
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T; // the fixture holds no bigint
const rules = validateTaxRules([fixture()]);
const est = (t: bigint, asOf: string, firstTx: string | null = null, r = rules) =>
  estimateTax({ turnoverToDate: money(t, UGX), asOf: d(asOf), firstTxDate: firstTx === null ? null : d(firstTx), rules: r });
const ok = (e: TaxEstimate) => {
  if (e.kind !== "ok") throw new Error(`expected ok, got ${e.kind}`);
  return e;
};

describe("validateTaxRules", () => {
  it("accepts the fixture and converts to bigint", () => {
    expect(rules[0]!.withRecords[2]).toEqual({ over: 200n, upto: 300n, base: 10n, rateBp: 2000n });
    expect(rules[0]!.ceiling).toBe(300n);
  });

  const broken: [string, (r: RawTaxRuleSet) => unknown][] = [
    ["discontinuous base", (r) => { r.with_records[2]!.base = 11; return [r]; }],
    ["a gap between bands", (r) => { r.with_records[1]!.upto = 199; return [r]; }],
    ["first band not at 0", (r) => { r.with_records[0]!.over = 1; return [r]; }],
    ["last band not at the ceiling", (r) => { r.ceiling_minor = 301; return [r]; }],
    ["over ≥ upto", (r) => { r.without_records[0]!.upto = 0; return [r]; }],
    ["a float rate", (r) => { r.with_records[1]!.rate_bp = 0.4; return [r]; }],
    ["an unsafe integer", (r) => { r.ceiling_minor = 2 ** 53; return [r]; }],
    ["a negative amount", (r) => { r.without_records[1]!.amount = -1; return [r]; }],
    ["a decreasing flat amount", (r) => { r.without_records[2]!.amount = 14; return [r]; }],
    ["a rate above 100%", (r) => { r.with_records[0]!.rate_bp = 10_001; return [r]; }],
    ["a bad effective date", (r) => { r.effective_from = "2026-02-30"; return [r]; }],
    ["a bad currency", (r) => { r.currency = "ugx"; return [r]; }],
    ["a bad fiscal year start", (r) => { r.fiscal_year_start = "13-01"; return [r]; }],
    ["an empty source", (r) => { r.source = " "; return [r]; }],
    ["another regime", (r) => { (r as { regime: string }).regime = "income"; return [r]; }],
    ["no bands", (r) => { r.with_records = []; return [r]; }],
    ["sets not ascending", (r) => [r, clone(r)]],
    ["sets with different FY starts", (r) => [r, { ...clone(r), effective_from: "2027-07-01", fiscal_year_start: "01-01" }]],
    ["an empty file", () => []],
    ["not an array", () => ({})],
  ];
  it.each(broken)("rejects %s", (_name, mutate) => {
    expect(() => validateTaxRules(mutate(clone(fixture())))).toThrow(TaxRulesError);
  });
});

describe("pickRules and selectBand", () => {
  const sets = validateTaxRules([fixture({ effective_from: "2025-07-01" }), fixture({ effective_from: "2027-07-01", source: "newer" })]);
  it("picks the latest set in force at the FY start, else no_rules", () => {
    expect(pickRules(sets, d("2026-07-01"))).toMatchObject({ ok: true, rules: { source: "test" } });
    expect(pickRules(sets, d("2027-07-01"))).toMatchObject({ ok: true, rules: { source: "newer" } });
    expect(pickRules(sets, d("2024-07-01"))).toEqual({ ok: false, reason: "no_rules" });
    const e = est(1n, "2024-12-01", null, sets);
    expect(e).toMatchObject({ kind: "no_rules", label: TAX_LABEL, fiscalYear: "2024/25" });
  });

  it("bands are lower-exclusive, upper-inclusive (Q2); ≤ 0 is band 0", () => {
    const b = rules[0]!.withRecords;
    expect([0n, -5n, 1n, 100n, 101n, 200n, 201n, 300n].map((t) => selectBand(b, t))).toEqual([0, 0, 0, 0, 1, 1, 2, 2]);
    expect(() => selectBand(b, 301n)).toThrow(RangeError);
  });
});

describe("estimateTax projection (ADR-0008 §5: half_up)", () => {
  it("< 30 days elapsed is too early; 30 is enough", () => {
    expect(est(20n, "2026-07-29")).toMatchObject({ kind: "too_early", daysElapsed: 29, label: TAX_LABEL });
    expect(ok(est(20n, "2026-07-30")).daysElapsed).toBe(30);
  });

  it("rounds T_proj half up: 4 × 365 / 40 = 36.5 → 37", () => {
    expect(ok(est(4n, "2026-08-09")).tProj.minor).toBe(37n);
    expect(ok(est(3n, "2026-08-09")).tProj.minor).toBe(27n); // 27.375
  });

  it("uses fy_days 366 in a leap FY", () => {
    expect(ok(est(10n, "2028-01-15")).tProj.minor).toBe(18n); // 10 × 366 / 199 = 18.39
  });

  it("mid-year start annualises from the first transaction and flags Q15; the tax is not pro-rated", () => {
    const e = ok(est(40n, "2027-03-01", "2027-01-01")); // 40 × 365 / 60 = 243.33 → 243
    expect(e.tProj.minor).toBe(243n);
    expect(e.withRecords.minor).toBe(10n + 9n); // 10 + 20% × 43 = 18.6 → 19
    expect(e.withoutRecords.minor).toBe(40n);
    expect(e.assumptions).toEqual(["Q15"]);
    expect(ok(est(40n, "2027-03-01", "2026-06-01")).assumptions).toEqual([]); // started before the FY
  });

  it("on the FY's last day the year is complete: T_proj = T_to_date, even for a mid-year start", () => {
    const e = ok(est(150n, "2027-06-30", "2027-06-20"));
    expect(e.tProj.minor).toBe(150n);
    expect(e.assumptions).toEqual([]);
  });

  it("net turnover ≤ 0 gives band 0 and tax 0, never a throw", () => {
    const e = ok(est(-500n, "2026-12-31"));
    expect(e.band.over.minor).toBe(0n);
    expect([e.withRecords.minor, e.withoutRecords.minor, e.saving.minor]).toEqual([0n, 0n, 0n]);
  });

  it("above the ceiling returns no figure", () => {
    expect(ok(est(300n, "2027-06-30")).withRecords.minor).toBe(30n);
    const e = est(301n, "2027-06-30");
    expect(e).toMatchObject({ kind: "above_ceiling", label: TAX_LABEL });
    expect(e).not.toHaveProperty("withRecords");
  });

  it("carries the label, rule date, source and verified flag", () => {
    expect(ok(est(150n, "2027-06-30"))).toMatchObject({
      label: TAX_LABEL, ruleEffectiveFrom: "2026-07-01", source: "test", verified: false, fiscalYear: "2026/27",
      band: { over: { minor: 100n }, upto: { minor: 200n } }, withRecords: { minor: 5n }, withoutRecords: { minor: 15n }, saving: { minor: 10n },
    });
  });

  it("rejects a currency mismatch and a first transaction after asOf", () => {
    expect(() => estimateTax({ turnoverToDate: money(1n, currencyCode("KES")), asOf: d("2027-06-30"), firstTxDate: null, rules })).toThrow(CurrencyMismatch);
    expect(() => est(1n, "2026-12-01", "2026-12-02")).toThrow(RangeError);
  });
});
