// Money is an integer count of minor units in one currency (ADR-0008, invariant 3).
// Never a float. Rounding happens only in divRound/mulBp, and every caller names the mode.

declare const currencyBrand: unique symbol;
/** ISO 4217 alphabetic code, e.g. "UGX". */
export type CurrencyCode = string & { readonly [currencyBrand]: true };

export type Money = { readonly minor: bigint; readonly currency: CurrencyCode };

/** half_up rounds half away from zero; floor rounds toward -inf; ceil toward +inf (ADR-0008 §3). */
export type RoundingMode = "half_up" | "floor" | "ceil";

export class CurrencyMismatch extends Error {
  constructor(a: CurrencyCode, b: CurrencyCode) {
    super(`Currency mismatch: ${a} vs ${b}`);
    this.name = "CurrencyMismatch";
  }
}

export function currencyCode(code: string): CurrencyCode {
  if (!/^[A-Z]{3}$/.test(code)) throw new RangeError(`Not an ISO 4217 code: ${JSON.stringify(code)}`);
  return code as CurrencyCode;
}

/** Any signed amount (a sum, a P&L effect). */
export function money(minor: bigint, currency: CurrencyCode): Money {
  if (typeof minor !== "bigint") throw new TypeError("Money.minor must be a bigint");
  return { minor, currency };
}

/** A ledger row amount: strictly > 0; the direction carries the sign (domain.md §16.1). */
export function ledgerAmount(minor: bigint, currency: CurrencyCode): Money {
  if (typeof minor !== "bigint" || minor <= 0n) throw new RangeError("A ledger amount must be a bigint > 0");
  return { minor, currency };
}

function same(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new CurrencyMismatch(a.currency, b.currency);
}

export function add(a: Money, b: Money): Money {
  same(a, b);
  return { minor: a.minor + b.minor, currency: a.currency };
}

export function sub(a: Money, b: Money): Money {
  same(a, b);
  return { minor: a.minor - b.minor, currency: a.currency };
}

export function negate(a: Money): Money {
  return { minor: -a.minor, currency: a.currency };
}

/** Sum in one currency. The currency is required so an empty list still has one. */
export function sum(items: readonly Money[], currency: CurrencyCode): Money {
  let total = 0n;
  for (const m of items) {
    if (m.currency !== currency) throw new CurrencyMismatch(currency, m.currency);
    total += m.minor;
  }
  return { minor: total, currency };
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  same(a, b);
  return a.minor < b.minor ? -1 : a.minor > b.minor ? 1 : 0;
}

/** n ÷ d rounded with the named mode. The only general-purpose rounding in the codebase. */
export function divRound(n: bigint, d: bigint, mode: RoundingMode): bigint {
  if (d === 0n) throw new RangeError("Division by zero");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const q = n / d; // truncates toward zero
  const r = n % d; // same sign as n
  if (r === 0n) return q;
  switch (mode) {
    case "floor":
      return n < 0n ? q - 1n : q;
    case "ceil":
      return n > 0n ? q + 1n : q;
    case "half_up": {
      const twice = (r < 0n ? -r : r) * 2n;
      return twice >= d ? q + (n < 0n ? -1n : 1n) : q;
    }
    default: {
      const never: never = mode;
      throw new RangeError(`Unknown rounding mode: ${String(never)}`);
    }
  }
}

/** m × bp ÷ 10000, rounded with the named mode. Rates are integer basis points. */
export function mulBp(m: Money, bp: bigint, mode: RoundingMode): Money {
  return { minor: divRound(m.minor * bp, 10_000n, mode), currency: m.currency };
}
