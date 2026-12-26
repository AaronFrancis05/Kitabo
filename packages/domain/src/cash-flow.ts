// Cash flow of one period, per wallet and in total (domain.md §3, §10), from sums already grouped by wallet,
// kind and direction. ledger.ts says which section a kind belongs to; this only adds up.
//   opening + operating + financing + transfers + waitingIn − waitingOut = closing
// A balance that isn't known, or that disagrees with the wallet's statement, is null: never a guess (B25 D9, D10).
import type { BusinessDate, DateRange } from "./dates.ts";
import { cashFlowEffect, type LedgerRow } from "./ledger.ts";
import { add, money, negate, sum, type CurrencyCode, type Money } from "./money.ts";

/** Stored next to figures computed here, so an old figure names the rules it came from. */
export const CASH_FLOW_VERSION = "cash-flow@1";

/** The balance a reconciled statement gave the wallet, and what has moved since. */
export type WalletStart = {
  readonly date: BusinessDate;
  readonly balance: Money;
  /** Net of the counted rows (confirmed and waiting) from `date` to the day before the period; 0 if it starts later. */
  readonly before: Money;
  /** Net of the counted rows inside the period, from `date` on. */
  readonly inside: Money;
};

export type WalletInput = {
  readonly id: string;
  /** Null: no reconciled statement has set one. Cash never has one. */
  readonly start: WalletStart | null;
  /** False when Kitabo's running balance differs from the last one printed on a statement (D10). */
  readonly agrees: boolean;
};

/** One row, or a sum of rows, of one wallet, kind and direction. `waiting` = `needs_review`; else `confirmed`. */
export type WalletSum = LedgerRow & { readonly waiting: boolean };

export type Flows = {
  /** The profit kinds. Over all wallets this equals the period's profit. */
  readonly operating: Money;
  /** The owner's own money and loans. */
  readonly financing: Money;
  /** Adds up to 0 over all wallets. */
  readonly transfers: Money;
  /** Both waiting figures are plain amounts, ≥ 0. They count in the balance and not in the profit. */
  readonly waitingIn: Money;
  readonly waitingOut: Money;
};

export type WalletFlow = Flows & {
  readonly id: string;
  readonly opening: Money | null;
  readonly closing: Money | null;
  /** Why a balance is missing. `starts_later`: the statement begins inside the period, so only `opening` is. */
  readonly why: "no_start" | "starts_later" | "disagrees" | null;
};

export type PeriodCashFlow = {
  readonly wallets: readonly WalletFlow[];
  /** `opening` and `closing` are null unless every wallet has one. */
  readonly total: Flows & { readonly opening: Money | null; readonly closing: Money | null };
};

/** The balance change the flows explain. */
export function netFlow(f: Flows): Money {
  return sum([f.operating, f.financing, f.transfers, f.waitingIn, negate(f.waitingOut)], f.operating.currency);
}

function flowsOf(rows: readonly WalletSum[], currency: CurrencyCode): Flows {
  const zero = money(0n, currency);
  const f = { operating: zero, financing: zero, transfers: zero, waitingIn: zero, waitingOut: zero };
  for (const r of rows) {
    const { section, amount } = cashFlowEffect(r); // also rejects a kind that can't go this way, and amounts ≤ 0
    if (r.waiting) {
      if (r.direction === "in") f.waitingIn = add(f.waitingIn, r.amount);
      else f.waitingOut = add(f.waitingOut, r.amount);
    } else if (section === "none") {
      f.transfers = add(f.transfers, r.direction === "in" ? r.amount : negate(r.amount));
    } else {
      f[section] = add(f[section], amount);
    }
  }
  return f;
}

function balances(w: WalletInput, flows: Flows, period: DateRange): Pick<WalletFlow, "opening" | "closing" | "why"> {
  if (w.start === null || w.start.date > period.end) return { opening: null, closing: null, why: "no_start" };
  if (!w.agrees) return { opening: null, closing: null, why: "disagrees" };
  const opening = add(w.start.balance, w.start.before);
  const closing = add(opening, w.start.inside);
  if (w.start.date > period.start) return { opening: null, closing, why: "starts_later" };
  // Two sums of the same rows. If they differ, the caller's query is wrong, and no balance can be trusted.
  if (closing.minor !== add(opening, netFlow(flows)).minor) throw new RangeError("cash flow: the balance and the flows disagree");
  return { opening, closing, why: null };
}

/** Throws when a row names a wallet that isn't in `wallets`: money must not disappear from the total. */
export function periodCashFlow(
  wallets: readonly WalletInput[], rows: readonly WalletSum[], period: DateRange, currency: CurrencyCode,
): PeriodCashFlow {
  const ids = new Set(wallets.map((w) => w.id));
  if (ids.size !== wallets.length) throw new RangeError("cash flow: a wallet is listed twice");
  if (rows.some((r) => !ids.has(r.accountId))) throw new RangeError("cash flow: a row of an unknown wallet");
  const out = wallets.map((w): WalletFlow => {
    const flows = flowsOf(rows.filter((r) => r.accountId === w.id), currency);
    return { id: w.id, ...flows, ...balances(w, flows, period) };
  });
  const all = (pick: (w: WalletFlow) => Money | null): Money | null => {
    const known = out.map(pick).filter((m) => m !== null);
    return out.length > 0 && known.length === out.length ? sum(known, currency) : null;
  };
  return { wallets: out, total: { ...flowsOf(rows, currency), opening: all((w) => w.opening), closing: all((w) => w.closing) } };
}
