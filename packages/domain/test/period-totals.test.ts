import { describe, expect, it } from "vitest";
import { isAllowed, KINDS, type Direction, type Kind } from "../src/ledger.ts";
import { currencyCode, ledgerAmount, sum } from "../src/money.ts";
import { periodPl, periodTotals, type CategoryRow } from "../src/period.ts";

const UGX = currencyCode("UGX");
const row = (kind: Kind, direction: Direction, minor: bigint, category: string = kind): CategoryRow =>
  ({ kind, direction, amount: ledgerAmount(minor, UGX), category });
/** [sales, other income, costs, profit] */
const figures = (rows: CategoryRow[]) => {
  const t = periodTotals(rows, UGX);
  return [t.sales.minor, t.otherIncome.minor, t.costs.minor, t.profit.minor];
};
const byCategory = (rows: CategoryRow[]) =>
  Object.fromEntries([...periodTotals(rows, UGX).costsByCategory].map(([code, m]) => [code, m.minor]));

describe("periodTotals (domain.md §10)", () => {
  // domain.md §4 worked examples
  it.each<[string, CategoryRow[], bigint[]]>([
    ["a customer pays 25,000", [row("sale", "in", 25_000n)], [25_000n, 0n, 0n, 25_000n]],
    ["a withdrawal: only the fee is a cost", [row("transfer", "out", 200_000n), row("transfer", "in", 200_000n), row("fee", "out", 3_500n)], [0n, 0n, 3_500n, -3_500n]],
    ["stock for 150,000", [row("stock_purchase", "out", 150_000n)], [0n, 0n, 150_000n, -150_000n]],
    ["school fees from the shop's wallet", [row("drawing", "out", 400_000n)], [0n, 0n, 0n, 0n]],
    ["a loan", [row("loan_in", "in", 2_000_000n)], [0n, 0n, 0n, 0n]],
    ["an instalment: only the interest is a cost", [row("loan_repayment", "out", 200_000n), row("expense", "out", 20_000n)], [0n, 0n, 20_000n, -20_000n]],
    ["the owner's own money", [row("capital_in", "in", 500_000n)], [0n, 0n, 0n, 0n]],
  ])("%s", (_name, rows, want) => expect(figures(rows)).toEqual(want));

  it("other income isn't sales, but it is in the profit", () => {
    expect(figures([row("sale", "in", 100n), row("other_income", "in", 40n), row("expense", "out", 30n)])).toEqual([100n, 40n, 30n, 110n]);
  });
  it("refunds cut sales and costs; more refunds than sales go below zero", () => {
    expect(figures([row("sale", "in", 100n), row("sale", "out", 130n), row("other_income", "in", 5n)])).toEqual([-30n, 5n, 0n, -25n]);
    expect(figures([row("stock_purchase", "out", 100n), row("stock_purchase", "in", 25n)])).toEqual([0n, 0n, 75n, -75n]);
  });
  it("costs per category, net of refunds; income, transfers and the owner's money have none", () => {
    expect(byCategory([
      row("sale", "in", 900n, "sales"), row("expense", "out", 50n, "transport"), row("expense", "out", 20n, "transport"),
      row("expense", "in", 5n, "transport"), row("fee", "out", 3n, "mobile_money_charges"), row("drawing", "out", 70n, "owner_drawings"),
      row("transfer", "out", 10n, "own_transfer"),
    ])).toEqual({ transport: 65n, mobile_money_charges: 3n });
  });
  it("an empty period is zero in the shop's currency", () => {
    expect(figures([])).toEqual([0n, 0n, 0n, 0n]);
    expect(periodTotals([], UGX).sales.currency).toBe(UGX);
  });

  it("property: agrees with periodPl, and the categories add up to the costs", () => {
    // A small seeded generator, so a failure repeats.
    let seed = 20_261_224;
    const next = (n: number) => (seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) % n;
    const allowed = KINDS.flatMap((k) => (["in", "out"] as const).filter((d) => isAllowed(k, d)).map((d) => [k, d] as const));
    for (let run = 0; run < 300; run++) {
      const rows = Array.from({ length: next(25) }, () => {
        const [k, d] = allowed[next(allowed.length)]!;
        return row(k, d, BigInt(1 + next(1_000_000)) * (next(10) === 0 ? 10_000_000_000n : 1n), `c${next(4)}`);
      });
      const t = periodTotals(rows, UGX);
      const p = periodPl(rows, UGX);
      expect(t.sales.minor + t.otherIncome.minor).toBe(p.income.minor);
      expect([t.costs, t.profit]).toEqual([p.costs, p.profit]);
      expect(sum([...t.costsByCategory.values()], UGX)).toEqual(t.costs);
    }
  });
});
