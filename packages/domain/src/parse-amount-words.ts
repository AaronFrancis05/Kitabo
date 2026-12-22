// Reads an amount spoken in number words ("forty-five thousand", "mitwalo ebiri mu enkumi ttaano") into
// exact minor units (B22, Q36). Every word must be known and fit the grammar; anything else fails, so the
// owner is asked to type it. It never repairs a word: "asatu" (30) and "esatu" (3) differ by one vowel.
// Integers only (invariant 3). The Luganda words are country-pack data (invariant 14).

/** One Luganda power of ten. Its number words agree with it, so "ebiri" can only count emitwalo. */
export interface NumberScale {
  value: number;
  singular: string[];
  plural: string[];
  /** Words for "one" beside the singular, or ending a compound ("kkumi n'emu"). */
  one: string[];
  units: Record<string, number | undefined>;
  /** True when the plural is normally left out: "bitaano" alone is 500. */
  bare: boolean;
}

export interface NumberWords {
  language: string;
  source: string;
  checked: string;
  verified: boolean;
  connectors: string[];
  /** Six to nine, which don't change form. */
  digits: Record<string, number>;
  ten: string;
  fixed: Record<string, number>;
  scales: NumberScale[];
}

export type ParseAmountWordsResult = { ok: true; minor: bigint } | { ok: false; reason: "not_number_words" | "too_small" };

const MAX_LENGTH = 150;
/** Below this, words are a count ("ssatu", "five"), not a shop amount. */
const MIN_WHOLE = 100;
const CURRENCY_WORDS = /^(?:ugx|ush|shs|sh)\.?\s+|\s+(?:shillings?|ssiringi|ssilingi|siringi|silingi|ugx|shs)$/g;

const EN_SMALL: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const EN_TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const EN_SCALES: Record<string, number> = { million: 1_000_000, thousand: 1_000 };

/** Own-property lookup, so a word like "constructor" is never found. */
const lookup = (table: Record<string, number>, word: string | undefined): number | undefined =>
  word !== undefined && Object.hasOwn(table, word) ? table[word] : undefined;

function parseEnglish(words: string[]): number | null {
  let i = 0;
  // "one".."nine hundred and ninety-nine"
  const group = (): number | null => {
    let value = 0;
    const lead = words[i] === "a" ? 1 : lookup(EN_SMALL, words[i]);
    if (lead !== undefined && words[i + 1] === "hundred") {
      if (lead > 9) return null;
      value = lead * 100;
      i += 2;
      if (words[i] === "and") i += 1;
      else if (i === words.length || lookup(EN_SCALES, words[i]) !== undefined) return value;
    } else if (words[i] === "a" && lookup(EN_SCALES, words[i + 1]) !== undefined) {
      i += 1;
      return 1;
    }
    const tens = lookup(EN_TENS, words[i]);
    if (tens !== undefined) {
      i += 1;
      const unit = lookup(EN_SMALL, words[i]);
      if (unit === undefined || unit > 9) return value + tens;
      i += 1;
      return value + tens + unit;
    }
    const small = lookup(EN_SMALL, words[i]);
    if (small === undefined) return null;
    i += 1;
    return value + small;
  };

  let total = 0;
  let last = Infinity;
  while (i < words.length) {
    if (total > 0 && words[i] === "and") i += 1;
    const value = group();
    if (value === null) return null;
    const scale = lookup(EN_SCALES, words[i]);
    if (scale !== undefined) i += 1;
    if ((scale ?? 1) >= last) return null; // scales must go down: "five thousand two million" isn't a number
    last = scale ?? 1;
    total += value * last;
  }
  return total;
}

/** Spelling varies in long sounds ("ssatu"/"satu", "kkumi"/"kumi"), so repeated letters count once. */
const squash = (word: string): string => word.replace(/(.)\1+/g, "$1");
const squashKeys = (table: Record<string, number | undefined>): Record<string, number> =>
  Object.fromEntries(Object.entries(table).flatMap(([word, value]) => (value === undefined ? [] : [[squash(word), value]])));

function parseLuganda(raw: string[], lexicon: NumberWords): number | null {
  const words = raw.map(squash);
  const connectors = new Set(lexicon.connectors.map(squash));
  const digits = squashKeys(lexicon.digits);
  const fixed = squashKeys(lexicon.fixed);
  const ten = squash(lexicon.ten);
  const scales = lexicon.scales.map((s) => ({
    ...s,
    singular: s.singular.map(squash),
    plural: s.plural.map(squash),
    one: s.one.map(squash),
    units: squashKeys(s.units),
  }));
  type Scale = (typeof scales)[number];
  const tens = scales.find((s) => s.value === 10);
  let i = 0;

  /** "ebiri", "mukaaga", "kkumi n'ebiri", "asatu", "nkaaga mu etaano": how many of `scale` there are, 2 to 99. */
  const multiplier = (scale: Scale): number | null => {
    const unit = lookup(scale.units, words[i]) ?? lookup(digits, words[i]);
    if (unit !== undefined) {
      i += 1;
      return unit;
    }
    if (scale.value < 10_000) return null; // 10 thousands is an omutwalo, not "enkumi kkumi"
    let value: number | undefined;
    if (words[i] === ten) value = 10;
    else {
      if (tens && tens.plural.includes(words[i] ?? "")) i += 1;
      value = tens && lookup(tens.units, words[i]);
      const noun = lookup(fixed, words[i]);
      if (value !== undefined) value *= 10;
      else if (noun !== undefined && noun < 100) value = noun;
    }
    if (value === undefined) return null;
    i += 1;
    // "kkumi n'ebiri", or with the connector written onto the word: "kkumi neebiri", "kkumi nagumu".
    const extraOf = (word: string): number | undefined =>
      lookup(scale.units, word) ?? lookup(digits, word) ?? (scale.one.includes(word) ? 1 : undefined);
    const after = words[i] ?? "";
    if (connectors.has(after)) {
      const extra = extraOf(words[i + 1] ?? "");
      if (extra === undefined) return value;
      i += 2;
      return value + extra;
    }
    for (const connector of connectors) {
      const extra = after.startsWith(connector) ? extraOf(after.slice(connector.length)) : undefined;
      if (extra !== undefined) {
        i += 1;
        return value + extra;
      }
    }
    return value;
  };

  /** One term and the power of ten it belongs to. */
  const term = (): { value: number; size: number } | null => {
    const word = words[i] ?? "";
    const noun = lookup(fixed, word);
    if (noun !== undefined) {
      i += 1;
      return { value: noun, size: noun >= 1000 ? 1000 : noun >= 100 ? 100 : 10 };
    }
    if (word === ten) {
      i += 1;
      return { value: 10, size: 10 };
    }
    for (const scale of scales) {
      if (scale.singular.includes(word)) {
        i += 1;
        if (scale.one.includes(words[i] ?? "")) i += 1;
        return { value: scale.value, size: scale.value };
      }
      if (scale.plural.includes(word)) {
        i += 1;
        const count = multiplier(scale);
        return count === null ? null : { value: count * scale.value, size: scale.value };
      }
      const bare = scale.bare ? lookup(scale.units, word) : undefined;
      if (bare !== undefined) {
        i += 1;
        return { value: bare * scale.value, size: scale.value };
      }
    }
    return null;
  };

  let total = 0;
  let last = Infinity;
  while (i < words.length) {
    if (total > 0 && connectors.has(words[i] ?? "")) i += 1;
    const next = term();
    if (next === null || next.size >= last) return null;
    last = next.size;
    total += next.value;
  }
  return total;
}

/** @param exponent the currency's minor-unit exponent (UGX = 0, V36). */
export function parseAmountWords(text: string, exponent: number, lexicon: NumberWords): ParseAmountWordsResult {
  if (!Number.isSafeInteger(exponent) || exponent < 0 || exponent > 6) throw new RangeError(`Bad currency exponent: ${exponent}`);
  const fail = { ok: false, reason: "not_number_words" } as const;
  if (text.length > MAX_LENGTH) return fail;
  const s = text.trim().toLowerCase().replace(/[.!?]+$/, "").replace(CURRENCY_WORDS, "");
  // Letters, spaces, hyphens and apostrophes only. A digit belongs to parseTypedAmount; a comma may join two amounts.
  if (!/^[a-z'’\-\s]+$/.test(s)) return fail;
  const words = s.split(/['’\-\s]+/).filter(Boolean);
  if (words.length === 0) return fail;
  const whole = parseEnglish(words) ?? parseLuganda(words, lexicon);
  if (whole === null) return fail;
  if (whole < MIN_WHOLE) return { ok: false, reason: "too_small" };
  return { ok: true, minor: BigInt(whole) * 10n ** BigInt(exponent) };
}
