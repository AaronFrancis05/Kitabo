// Profit and loss of one period (domain.md §10), from sums already grouped by kind and direction.
// The caller picks the rows: only `confirmed` ones count. The rules stay in ledger.ts: this only adds up
// what plEffect says, so refunds reverse and transfers and financing count for nothing.
import { KIND_RULES, plEffect, type PlRow } from "./ledger.ts";
import { add, negate, sum, type CurrencyCode, type Money } from "./money.ts";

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
