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

export type ParseTypedAmountFailure = ParseAmountFailure | "no_numerals";
export type ParseTypedAmountResult = { ok: true; minor: bigint } | { ok: false; reason: ParseTypedAmountFailure };

// Currency markers owners type around a number (B13). Prefix: UGX, USh, Shs, Sh, each with an
// optional "." ("sh.300,000"). Suffix: "/=" or "=/" ("45,000/="). Longer names come first.
const CURRENCY_PREFIX = /^(?:UGX|USh|Shs|Sh)\.?\s*/i;
const CURRENCY_SUFFIX = /\s*(?:\/=|=\/)$/;
const WORD_SUFFIX = /^(.*?\d)\s*(thousand|million|k|m)$/i;
const WORD_POWER: Record<string, string> = { thousand: "k", million: "m", k: "k", m: "m" };

/**
 * Parses an amount excerpt as an owner typed it ("UGX 25,000", "45,000/=", "2 million",
 * "300 thousand") by stripping currency markers, mapping "thousand"/"million" to k/m and calling
 * parseAmountText. Text with no digits (Luganda number words, Q36) fails with "no_numerals", so the
 * item goes to review. Never a float (ADR-0008 §6).
 */
export function parseTypedAmount(text: string, exponent: number): ParseTypedAmountResult {
  let s = text.trim();
  if (s === "") return parseAmountText(s, exponent);
  if (!/\d/.test(s)) return { ok: false, reason: "no_numerals" };
  s = s.replace(CURRENCY_SUFFIX, "").replace(CURRENCY_PREFIX, "").trim();
  const word = WORD_SUFFIX.exec(s);
  if (word) {
    const [, number = "", unit = ""] = word;
    s = number.trim() + (WORD_POWER[unit.toLowerCase()] ?? "");
  }
  return parseAmountText(s, exponent);
}

/** One row of a country pack's currency table (`currencies.json`): ISO code + minor-unit exponent. */
export interface CurrencyUnit {
  code: string;
  exponent: number;
}

export type SplitCurrencyResult =
  | { ok: true; currency: string; exponent: number; rest: string; marked: boolean }
  | { ok: false; reason: "unknown_currency"; code: string | null };

// Local marks for the Uganda shilling (B13). Longer names come first; "Sh." takes an optional dot.
const UGX_PREFIX = /^(?:UGX|USh|Shs|Sh)\.?\s*(?=\d)/i;
const ISO_PREFIX = /^([A-Za-z]{3})\.?\s*(?=\d)/;
const ISO_SUFFIX = /(?<=\d)\s*([A-Za-z]{3})$/;
const SYMBOL = /^\p{Sc}|\p{Sc}$/u;

/**
 * Finds the currency of an amount excerpt (B13 SMS plan): a leading ISO code from the pack's
 * table ("USD 23.60"), a local shilling mark ("sh.300,000", "45,000/=") → UGX, or no mark → the
 * business currency. A code or symbol the table doesn't hold ("KES 500", "$5") is unknown: never
 * guessed, so the item goes to review. `rest` is the excerpt with the mark removed.
 */
export function splitCurrency(text: string, table: readonly CurrencyUnit[], fallback: string): SplitCurrencyResult {
  const find = (code: string) => table.find((c) => c.code === code.toUpperCase());
  const base = find(fallback);
  if (!base) throw new RangeError(`Business currency ${fallback} is not in the currency table`);
  const s = text.trim();
  const unit = (code: string, rest: string): SplitCurrencyResult => {
    const c = find(code);
    return c ? { ok: true, currency: c.code, exponent: c.exponent, rest: rest.trim(), marked: true } : { ok: false, reason: "unknown_currency", code: code.toUpperCase() };
  };

  if (UGX_PREFIX.test(s)) return unit("UGX", s.replace(UGX_PREFIX, ""));
  if (CURRENCY_SUFFIX.test(s)) return unit("UGX", s.replace(CURRENCY_SUFFIX, ""));
  const prefix = ISO_PREFIX.exec(s);
  if (prefix) return unit(prefix[1] ?? "", s.slice(prefix[0].length));
  const suffix = ISO_SUFFIX.exec(s);
  if (suffix && find(suffix[1] ?? "")) return unit(suffix[1] ?? "", s.slice(0, suffix.index));
  if (SYMBOL.test(s)) return { ok: false, reason: "unknown_currency", code: null };
  return { ok: true, currency: base.code, exponent: base.exponent, rest: s, marked: false };
}
