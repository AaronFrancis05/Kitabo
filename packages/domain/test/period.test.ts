import { describe, expect, it } from "vitest";
import { isAllowed, KINDS, plEffect, type Direction, type Kind, type PlRow } from "../src/ledger.ts";
import { currencyCode, CurrencyMismatch, ledgerAmount, sum } from "../src/money.ts";
import { periodPl } from "../src/period.ts";

const UGX = currencyCode("UGX");
const row = (kind: Kind, direction: Direction, minor: bigint): PlRow => ({ kind, direction, amount: ledgerAmount(minor, UGX) });
const figures = (rows: PlRow[]) => {
  const p = periodPl(rows, UGX);
  return [p.income.minor, p.costs.minor, p.profit.minor];
};

// domain.md §4 worked examples: [income, costs, profit]
const EXAMPLES: [string, PlRow[], bigint[]][] = [
  ["a customer pays 25,000", [row("sale", "in", 25_000n)], [25_000n, 0n, 25_000n]],
  ["a withdrawal of 200,000 with a 3,500 fee: only the fee is a cost",
    [row("transfer", "out", 200_000n), row("transfer", "in", 200_000n), row("fee", "out", 3_500n)], [0n, 3_500n, -3_500n]],
  ["stock for 150,000", [row("stock_purchase", "out", 150_000n)], [0n, 150_000n, -150_000n]],
  ["airtime for 10,000", [row("expense", "out", 10_000n)], [0n, 10_000n, -10_000n]],
  ["school fees from the shop's wallet are not a cost", [row("drawing", "out", 400_000n)], [0n, 0n, 0n]],
  ["a loan is not income", [row("loan_in", "in", 2_000_000n)], [0n, 0n, 0n]],
  ["an instalment: only the interest is a cost", [row("loan_repayment", "out", 200_000n), row("expense", "out", 20_000n)], [0n, 20_000n, -20_000n]],
  ["the owner's own money is not income", [row("capital_in", "in", 500_000n)], [0n, 0n, 0n]],
];

describe("periodPl (domain.md §10)", () => {
  it.each(EXAMPLES)("%s", (_name, rows, want) => expect(figures(rows)).toEqual(want));

  it("adds other income to sales", () => {
    expect(figures([row("sale", "in", 100n), row("other_income", "in", 40n)])).toEqual([140n, 0n, 140n]);
  });
  it("a refund to a customer cuts income; a supplier's refund and a fee reversal cut costs", () => {
    expect(figures([row("sale", "in", 100n), row("sale", "out", 30n)])).toEqual([70n, 0n, 70n]);
    expect(figures([row("stock_purchase", "out", 100n), row("stock_purchase", "in", 25n), row("fee", "out", 10n), row("fee", "in", 4n)]))
      .toEqual([0n, 81n, -81n]);
  });
  it("more refunds than sales leave income below zero", () => {
    expect(figures([row("sale", "in", 10n), row("sale", "out", 30n)])).toEqual([-20n, 0n, -20n]);
  });
  it("the plan's normal and loss weeks", () => {
    expect(figures([row("sale", "in", 1_250_000n), row("stock_purchase", "out", 900_000n)])).toEqual([1_250_000n, 900_000n, 350_000n]);
    expect(figures([row("sale", "in", 100_000n), row("expense", "out", 150_000n)])).toEqual([100_000n, 150_000n, -50_000n]);
  });
  it("an empty period is zero in the shop's currency", () => {
    expect(periodPl([], UGX)).toEqual({ income: { minor: 0n, currency: UGX }, costs: { minor: 0n, currency: UGX }, profit: { minor: 0n, currency: UGX } });
  });
  it("refuses a second currency, a zero amount and a forbidden direction", () => {
    expect(() => periodPl([{ ...row("sale", "in", 1n), amount: ledgerAmount(1n, currencyCode("USD")) }], UGX)).toThrow(CurrencyMismatch);
    expect(() => periodPl([{ kind: "sale", direction: "in", amount: { minor: 0n, currency: UGX } }], UGX)).toThrow(RangeError);
    expect(() => periodPl([row("loan_in", "out", 1n)], UGX)).toThrow(RangeError);
  });

  it("property: profit = Σ plEffect = income − costs, and grouping rows first changes nothing", () => {
    // A small seeded generator, so a failure repeats.
    let seed = 20_261_223;
    const next = (n: number) => (seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) % n;
    const allowed = KINDS.flatMap((k) => (["in", "out"] as const).filter((d) => isAllowed(k, d)).map((d) => [k, d] as const));
    for (let run = 0; run < 300; run++) {
      const rows = Array.from({ length: next(25) }, () => {
        const [k, d] = allowed[next(allowed.length)]!;
        return row(k, d, BigInt(1 + next(1_000_000)) * (next(10) === 0 ? 10_000_000_000n : 1n));
      });
      const p = periodPl(rows, UGX);
      expect(p.profit).toEqual(sum(rows.map(plEffect), UGX));
      expect(p.income.minor - p.costs.minor).toBe(p.profit.minor);
      const groups = new Map<string, PlRow>();
      for (const r of rows) {
        const g = groups.get(`${r.kind} ${r.direction}`);
        groups.set(`${r.kind} ${r.direction}`, g ? row(r.kind, r.direction, g.amount.minor + r.amount.minor) : r);
      }
      expect(periodPl([...groups.values()], UGX)).toEqual(p);
    }
  });
});
