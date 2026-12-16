// Runs the real ug/tax.json through the domain calculator (domain.md §12, §16.9; invariant 14).
// This file runs whenever the rule file changes, so a discontinuous edit fails CI.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  currencyCode, estimateTax, money, parseBusinessDate as d, selectBand, TAX_LABEL, taxWithoutRecords, taxWithRecords,
  validateTaxRules, type RawTaxRuleSet,
} from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { currencies, ugTax } from "../src/index.ts";

const UGX = currencyCode("UGX");
const sets = validateTaxRules(ugTax);
const rules = sets[sets.length - 1]!;

describe("currencies.json", () => {
  it("UGX has 0 minor units (V36) and USD 2 (V74), each with a source and date", () => {
    expect(currencies).toEqual([
      expect.objectContaining({ code: "UGX", exponent: 0, checked: "2026-12-12" }),
      expect.objectContaining({ code: "USD", exponent: 2, checked: "2026-12-15" }),
    ]);
    for (const c of currencies) expect(c.source).toMatch(/^https:\/\//);
  });
});

describe("ug/tax.json is valid, dated and sourced", () => {
  it("validates (sorted, contiguous, continuous) and says whether it is verified", () => {
    for (const s of sets) {
      expect(s.source.length).toBeGreaterThan(0);
      expect(typeof s.verified).toBe("boolean");
      expect(s.fiscalYearStart).toBe("07-01");
    }
  });

  it("fails validation when one base breaks continuity (30M band: 80000 → 80001)", () => {
    const broken = structuredClone(ugTax) as RawTaxRuleSet[];
    const band = broken[broken.length - 1]!.with_records.find((b) => b.over === 30_000_000)!;
    band.base += 1;
    expect(() => validateTaxRules(broken)).toThrow(/discontinuous/);
  });
});

describe("domain.md §12 test table", () => {
  // [T, with records, without records]; null = out of regime
  const table: [bigint, bigint | null, bigint | null][] = [
    [10_000_000n, 0n, 0n],
    [10_000_001n, 0n, 80_000n],
    [30_000_000n, 80_000n, 80_000n],
    [40_000_000n, 130_000n, 200_000n],
    [50_000_000n, 180_000n, 200_000n],
    [80_000_000n, 360_000n, 400_000n],
    [100_000_000n, 500_000n, 900_000n],
    [120_000_000n, 640_000n, 900_000n],
    [150_000_000n, 850_000n, 900_000n],
    [150_000_001n, null, null],
  ];
  it.each(table)("T = %s", (t, withR, withoutR) => {
    // On the FY's last day T_proj = T_to_date, so the table tests the bands, not the projection.
    const e = estimateTax({ turnoverToDate: money(t, UGX), asOf: d("2027-06-30"), firstTxDate: null, rules: sets });
    expect(e.label).toBe(TAX_LABEL);
    if (withR === null) {
      expect(e.kind).toBe("above_ceiling");
      return;
    }
    if (e.kind !== "ok") throw new Error(e.kind);
    expect(e.withRecords.minor).toBe(withR);
    expect(e.withoutRecords.minor).toBe(withoutR);
    expect(e.saving.minor).toBe(withoutR! - withR);
    expect(e).toMatchObject({ ruleEffectiveFrom: rules.effectiveFrom, source: rules.source, verified: rules.verified });
  });
});

describe("band edges (over − 1, over, over + 1, upto) on both schedules", () => {
  const edges = rules.withRecords.flatMap((b) => [b.over - 1n, b.over, b.over + 1n, b.upto]).filter((t) => t >= 0n);
  it.each(edges.map((t) => [t]))("T = %s", (t) => {
    // with records: continuous, so one more shilling changes the tax by at most 1 (rates < 100%)
    const step = taxWithRecords(rules, t + 1n <= rules.ceiling ? t + 1n : t) - taxWithRecords(rules, t);
    expect(step >= 0n && step <= 1n).toBe(true);
    // the band is lower-exclusive, upper-inclusive (Q2)
    const i = selectBand(rules.withRecords, t);
    const b = rules.withRecords[i]!;
    expect(t <= 0n || (b.over < t && t <= b.upto)).toBe(true);
    // without records: the flat amount of the band T is in
    expect(taxWithoutRecords(rules, t)).toBe(t <= 0n ? 0n : rules.withoutRecords[selectBand(rules.withoutRecords, t)]!.amount);
  });

  it("each with-records base equals the tax at the band's lower edge", () => {
    for (const b of rules.withRecords) expect(taxWithRecords(rules, b.over)).toBe(b.base);
  });
});

describe("seeded property loop (10,000 values, fixed seed)", () => {
  it("tax is monotonic in T, with records ≤ T, and saving ≥ 0", () => {
    let x = 20261214n; // fixed seed: a failure reproduces exactly
    const next = () => (x = (x * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n);
    for (let i = 0; i < 10_000; i++) {
      const t = next() % (rules.ceiling + 1n);
      const dt = next() % 1_000_000n;
      const u = t + dt > rules.ceiling ? rules.ceiling : t + dt;
      const w = taxWithRecords(rules, t);
      expect(w <= taxWithRecords(rules, u), `with records at ${t} vs ${u}`).toBe(true);
      expect(taxWithoutRecords(rules, t) <= taxWithoutRecords(rules, u), `without records at ${t} vs ${u}`).toBe(true);
      expect(w <= t).toBe(true);
      expect(taxWithoutRecords(rules, t) - w >= 0n, `saving at ${t}`).toBe(true);
    }
  });
});

describe("no band figure is hard-coded in domain logic (invariant 14)", () => {
  it("packages/domain/src contains none of tax.json's amounts", () => {
    const dir = join(import.meta.dirname, "..", "..", "domain", "src");
    const source = readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    const figures = new Set<string>();
    for (const s of ugTax) {
      figures.add(String(s.ceiling_minor));
      for (const b of s.with_records) [b.over, b.upto, b.base].forEach((n) => figures.add(String(n)));
      for (const b of s.without_records) [b.over, b.upto, b.amount].forEach((n) => figures.add(String(n)));
    }
    for (const f of [...figures].filter((n) => n.length >= 5)) {
      const pattern = new RegExp(`(?<![\\d_])${f.split("").join("_?")}(?![\\d_])`);
      expect(pattern.test(source), `domain src contains ${f}`).toBe(false);
    }
  });
});
