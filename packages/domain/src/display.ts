// The only entry point apps/web may import from domain (ADR-0001). Formats exactly: the bigint
// becomes a decimal string, never a float (ADR-0008 §8).
import type { Money } from "./money.ts";

/** The exact decimal text of an amount, without its sign. */
function decimal(minor: bigint, exponent: number): Intl.StringNumericLiteral {
  if (!Number.isSafeInteger(exponent) || exponent < 0 || exponent > 6) throw new RangeError(`Bad exponent: ${exponent}`);
  const digits = (minor < 0n ? -minor : minor).toString().padStart(exponent + 1, "0");
  const whole = digits.slice(0, digits.length - exponent);
  return `${whole}${exponent > 0 ? "." + digits.slice(digits.length - exponent) : ""}` as Intl.StringNumericLiteral;
}

const fractions = (exponent: number) => ({ minimumFractionDigits: exponent, maximumFractionDigits: exponent });

/**
 * @param exponent the currency's minor-unit exponent from the country pack (UGX = 0).
 * @param options `plus` shows "+" on an amount above zero, for one movement of money in. `code` shows
 *   "UGX", as the screens do, where a locale has its own sign ("USh" in en-UG).
 */
export function formatMoney(m: Money, locale: string, exponent: number, options: { plus?: boolean; code?: boolean } = {}): string {
  const nf = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: m.currency,
    currencyDisplay: options.code ? "code" : "symbol",
    signDisplay: options.plus ? "exceptZero" : "auto",
    ...fractions(exponent),
  });
  return nf.format(`${m.minor < 0n ? "-" : ""}${decimal(m.minor, exponent)}` as Intl.StringNumericLiteral);
}

/** The figure alone, with no sign and no currency: "45,000". For text that says both in words. */
export function formatFigure(m: Money, locale: string, exponent: number): string {
  return new Intl.NumberFormat(locale, fractions(exponent)).format(decimal(m.minor, exponent));
}
