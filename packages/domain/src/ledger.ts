// What each transaction kind means (domain.md §4), as data, plus the per-row classification that
// reports and the tax estimate build on. Cash basis, single entry; `direction` carries the sign.
import { money, type Money } from "./money.ts";

export const KINDS = [
  "sale", "other_income", "stock_purchase", "expense", "fee",
  "transfer", "drawing", "capital_in", "loan_in", "loan_repayment",
] as const;
export type Kind = (typeof KINDS)[number];
export type Direction = "in" | "out";

export type PlLine = "income" | "cost_of_goods" | "expense" | "none";
export type CashFlowSection = "operating" | "financing" | "none";
export type KindRule = {
  /** "pair" = a transfer: one out leg and one in leg. */
  normal: Direction | "pair";
  /** May the row run against its normal direction (a refund or reversal)? */
  reversible: boolean;
  pl: PlLine;
  /** Counts as presumptive-tax turnover (net of refunds). other_income is excluded until Q1. */
  turnover: boolean;
  cashFlow: CashFlowSection;
};

/** domain.md §4, one row per kind. The DB check `transactions_kind_direction` mirrors `isAllowed`. */
export const KIND_RULES: Readonly<Record<Kind, Readonly<KindRule>>> = {
  sale: { normal: "in", reversible: true, pl: "income", turnover: true, cashFlow: "operating" },
  other_income: { normal: "in", reversible: false, pl: "income", turnover: false, cashFlow: "operating" },
  stock_purchase: { normal: "out", reversible: true, pl: "cost_of_goods", turnover: false, cashFlow: "operating" },
  expense: { normal: "out", reversible: true, pl: "expense", turnover: false, cashFlow: "operating" },
  fee: { normal: "out", reversible: true, pl: "expense", turnover: false, cashFlow: "operating" },
  transfer: { normal: "pair", reversible: false, pl: "none", turnover: false, cashFlow: "none" },
  drawing: { normal: "out", reversible: false, pl: "none", turnover: false, cashFlow: "financing" },
  capital_in: { normal: "in", reversible: false, pl: "none", turnover: false, cashFlow: "financing" },
  loan_in: { normal: "in", reversible: false, pl: "none", turnover: false, cashFlow: "financing" },
  loan_repayment: { normal: "out", reversible: false, pl: "none", turnover: false, cashFlow: "financing" },
};

export type LedgerRow = {
  readonly kind: Kind;
  readonly direction: Direction;
  /** > 0; the direction carries the sign. */
  readonly amount: Money;
  readonly accountId: string;
};

/** What the profit rules need of a row, or of a sum of rows with one kind and direction. */
export type PlRow = Omit<LedgerRow, "accountId">;

export function isAllowed(kind: Kind, direction: Direction): boolean {
  const rule = KIND_RULES[kind];
  return rule.normal === "pair" || rule.normal === direction || rule.reversible;
}

/** True for a refund or reversal (sale out, expense in, …). B15 applies the confidence penalty. */
export function isReversed(kind: Kind, direction: Direction): boolean {
  assertAllowed(kind, direction);
  const normal = KIND_RULES[kind].normal;
  return normal !== "pair" && normal !== direction;
}

function assertAllowed(kind: Kind, direction: Direction): void {
  if (!isAllowed(kind, direction)) throw new RangeError(`${kind} ${direction} is not allowed (domain.md §4)`);
}

function signed(row: PlRow): Money {
  assertAllowed(row.kind, row.direction);
  if (row.amount.minor <= 0n) throw new RangeError("A ledger amount must be > 0 (domain.md §16.1)");
  return money(row.direction === "in" ? row.amount.minor : -row.amount.minor, row.amount.currency);
}

const zero = (row: PlRow) => money(0n, row.amount.currency);

/** Signed effect on profit: income +, costs −, refunds reverse; transfers and financing are 0. */
export function plEffect(row: PlRow): Money {
  const s = signed(row);
  return KIND_RULES[row.kind].pl === "none" ? zero(row) : s;
}

/** Signed effect on presumptive-tax turnover: sales +, refunds to customers −. */
export function turnoverEffect(row: LedgerRow): Money {
  const s = signed(row);
  return KIND_RULES[row.kind].turnover ? s : zero(row);
}

/** The cash-flow section and signed amount; transfers net to zero so they sit in "none". */
export function cashFlowEffect(row: LedgerRow): { section: CashFlowSection; amount: Money } {
  const s = signed(row);
  const section = KIND_RULES[row.kind].cashFlow;
  return { section, amount: section === "none" ? zero(row) : s };
}

export type TransferPairCheck =
  | { ok: true }
  | { ok: false; reason: "not_transfer" | "not_out_and_in" | "currency_mismatch" | "amount_mismatch" | "same_account" };

/** domain.md §16.2: one out + one in, equal amount and currency, different accounts. Order-free. */
export function checkTransferPair(a: LedgerRow, b: LedgerRow): TransferPairCheck {
  if (a.kind !== "transfer" || b.kind !== "transfer") return { ok: false, reason: "not_transfer" };
  if (a.direction === b.direction) return { ok: false, reason: "not_out_and_in" };
  if (a.amount.currency !== b.amount.currency) return { ok: false, reason: "currency_mismatch" };
  if (a.amount.minor !== b.amount.minor) return { ok: false, reason: "amount_mismatch" };
  if (a.accountId === b.accountId) return { ok: false, reason: "same_account" };
  return { ok: true };
}
