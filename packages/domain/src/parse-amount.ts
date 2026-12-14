// Parses an amount an owner typed or said ("25,000", "300k", "1.5m") into exact minor units
// (ADR-0008 §6). Digit strings and BigInt only: never a float. Anything ambiguous, or with a
// fraction finer than the currency's minor unit, fails so the item goes to review.
// Luganda number words and surrounding text are B13's job; this takes the numeric token only.

export type ParseAmountFailure =
  | "empty"
  | "too_long"
  | "sign"
  | "bad_format"
  | "ambiguous_separator"
  | "fraction_below_minor_unit"
  | "zero";

export type ParseAmountResult = { ok: true; minor: bigint } | { ok: false; reason: ParseAmountFailure };

const MAX_LENGTH = 30;
// Either valid 3-digit grouping with one consistent separator ("," or a space), or plain digits;
// then an optional "." fraction and an optional k/m suffix.
const AMOUNT = /^(?:(\d{1,3}(?:([, ])\d{3})(?:\2\d{3})*)|(\d+))(?:\.(\d+))?([km])?$/i;
const SUFFIX_POWER: Record<string, number> = { k: 3, m: 6 };

/** @param exponent the currency's minor-unit exponent (UGX = 0, V36). */
export function parseAmountText(text: string, exponent: number): ParseAmountResult {
  if (!Number.isSafeInteger(exponent) || exponent < 0 || exponent > 6) {
    throw new RangeError(`Bad currency exponent: ${exponent}`);
  }
  const s = text.trim();
  if (s === "") return { ok: false, reason: "empty" };
  if (s.length > MAX_LENGTH) return { ok: false, reason: "too_long" };
  if (/^[+\-−]/.test(s)) return { ok: false, reason: "sign" };

  const m = AMOUNT.exec(s);
  if (!m) return { ok: false, reason: "bad_format" };
  const [, grouped, separator, plain, fraction = "", suffix] = m;
  const integer = grouped !== undefined ? grouped.split(separator ?? ",").join("") : (plain ?? "");

  // "25.000" may be 25 or 25,000 (a dot used as a thousands separator): don't guess.
  if (grouped === undefined && suffix === undefined && fraction.length === 3 && exponent < 3) {
    return { ok: false, reason: "ambiguous_separator" };
  }

  const scale = BigInt(exponent + (suffix ? (SUFFIX_POWER[suffix.toLowerCase()] ?? 0) : 0));
  const numerator = BigInt(integer + fraction) * 10n ** scale;
  const denominator = 10n ** BigInt(fraction.length);
  if (numerator % denominator !== 0n) return { ok: false, reason: "fraction_below_minor_unit" };
  const minor = numerator / denominator;
  if (minor === 0n) return { ok: false, reason: "zero" };
  return { ok: true, minor };
}
