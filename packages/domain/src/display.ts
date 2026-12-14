// The only entry point apps/web may import from domain (ADR-0001). Formats exactly: the bigint
// becomes a decimal string, never a float (ADR-0008 §8). The visible style ("USh" vs "UGX") is D3/D5's call.
import type { Money } from "./money.ts";

/** @param exponent the currency's minor-unit exponent from the country pack (UGX = 0). */
export function formatMoney(m: Money, locale: string, exponent: number): string {
  if (!Number.isSafeInteger(exponent) || exponent < 0 || exponent > 6) throw new RangeError(`Bad exponent: ${exponent}`);
  const negative = m.minor < 0n;
  const digits = (negative ? -m.minor : m.minor).toString().padStart(exponent + 1, "0");
  const whole = digits.slice(0, digits.length - exponent);
  const decimal = `${negative ? "-" : ""}${whole}${exponent > 0 ? "." + digits.slice(digits.length - exponent) : ""}`;
  const nf = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: m.currency,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  });
  return nf.format(decimal as Intl.StringNumericLiteral);
}
