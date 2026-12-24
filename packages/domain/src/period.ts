// Profit and loss of one period (domain.md §10), from sums already grouped by kind and direction.
// The caller picks the rows: only `confirmed` ones count. The rules stay in ledger.ts: this only adds up
// what plEffect says, so refunds reverse and transfers and financing count for nothing.
import { KIND_RULES, plEffect, type PlRow } from "./ledger.ts";
import { add, negate, sub, sum, type CurrencyCode, type Money } from "./money.ts";

/** Stored next to figures computed here, so an old figure names the rules it came from. */
export const PERIOD_PL_VERSION = "period-pl@1";

export type PeriodPl = {
  /** Sales plus other income, net of refunds to customers. Below zero when refunds are larger. */
  readonly income: Money;
  /** Stock, expenses and fees, net of refunds. Positive = money spent. */
  readonly costs: Money;
  /** income − costs. */
  readonly profit: Money;
};

/** One row, or one sum of rows with the same kind and direction: the result is the same either way. */
export function periodPl(rows: readonly PlRow[], currency: CurrencyCode): PeriodPl {
  const income = sum(rows.filter((r) => KIND_RULES[r.kind].pl === "income").map(plEffect), currency);
  const spent = sum(rows.filter((r) => KIND_RULES[r.kind].pl !== "income").map(plEffect), currency);
  return { income, costs: negate(spent), profit: add(income, spent) };
}

/** A row, or a sum of rows, with the code of its category. */
export type CategoryRow = PlRow & { readonly category: string };

export type PeriodTotals = {
  /** `sale` only, net of refunds to customers (domain.md §10). Below zero when refunds are larger. */
  readonly sales: Money;
  readonly otherIncome: Money;
  /** Stock, expenses and fees, net of refunds. Positive = money spent. */
  readonly costs: Money;
  /** sales + otherIncome − costs. */
  readonly profit: Money;
  /** Costs per category code, net of refunds; they add up to `costs`. Only categories with a cost row appear. */
  readonly costsByCategory: ReadonlyMap<string, Money>;
};

/** periodPl with sales and each cost category shown apart. Same rules, so the two always agree. */
export function periodTotals(rows: readonly CategoryRow[], currency: CurrencyCode): PeriodTotals {
  const { income, costs, profit } = periodPl(rows, currency);
  const sales = sum(rows.filter((r) => r.kind === "sale").map(plEffect), currency);
  const costsByCategory = new Map<string, Money>();
  for (const r of rows) {
    const { pl } = KIND_RULES[r.kind];
    if (pl === "none" || pl === "income") continue;
    const spent = negate(plEffect(r));
    const before = costsByCategory.get(r.category);
    costsByCategory.set(r.category, before ? add(before, spent) : spent);
  }
  return { sales, otherIncome: sub(income, sales), costs, profit, costsByCategory };
}
