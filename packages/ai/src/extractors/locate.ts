// Code locates the model's verbatim excerpts in the message as received (B13, "the model copies,
// code locates"). A found excerpt proves the text was really in the message, and gives the
// {char_start, char_end} locator (invariant 5). Models miscount characters, so we never ask for offsets.
//
// The model saw the tokenised text: phones were «Pn» and a literal «/» became <</>>. So a token in
// an excerpt matches any phone in the original whose E.164 is that token's number, "<<" matches
// "<<" or "«", and any run of whitespace matches any run of whitespace. Nothing else is fuzzy.
import { isPhoneToken, toE164, type PhonePattern, type PhoneTokenMap } from "../phone-tokens.ts";
import type { CharLocator } from "./text-types.ts";

const TOKEN_SPLIT = /(«P[1-9][0-9]*»)/;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function literal(piece: string): string {
  return piece
    .split(/(\s+|<<|>>)/)
    .map((part) => {
      if (part === "") return "";
      if (/^\s+$/.test(part)) return "\\s+";
      if (part === "<<") return "(?:<<|«)";
      if (part === ">>") return "(?:>>|»)";
      return escape(part);
    })
    .join("");
}

/** One per message. Remembers which occurrences each kind of excerpt has used, so repeats take the next one. */
export class ExcerptLocator {
  readonly #original: string;
  readonly #rule: PhonePattern;
  readonly #tokens: PhoneTokenMap;
  readonly #used = new Map<string, Set<number>>();

  constructor(original: string, rule: PhonePattern, tokens: PhoneTokenMap) {
    this.#original = original;
    this.#rule = rule;
    this.#tokens = tokens;
  }

  /** Every occurrence of the excerpt, in order; empty when it isn't in the message. */
  occurrences(excerpt: string): CharLocator[] {
    const trimmed = excerpt.trim();
    if (trimmed === "") return [];
    const pieces = trimmed.split(TOKEN_SPLIT);
    const tokens: string[] = [];
    let source = "";
    for (const piece of pieces) {
      if (isPhoneToken(piece)) {
        if (!this.#tokens.has(piece)) return []; // a token we never issued
        source += `(?<t${tokens.length}>${this.#rule.pattern})`;
        tokens.push(piece);
      } else {
        source += literal(piece);
      }
    }
    // Whole words and numbers only: "5,000" must not be found inside "45,000", nor "300k" inside "300kg".
    const ALNUM = /^[A-Za-z0-9]/;
    if (ALNUM.test(trimmed)) source = `(?<![A-Za-z0-9_])(?<!\\d[.,])${source}`;
    if (ALNUM.test(trimmed.slice(-1))) source = `${source}(?![A-Za-z0-9_])(?![.,]\\d)`;
    const re = new RegExp(source, "g");
    const out: CharLocator[] = [];
    for (let m = re.exec(this.#original); m !== null; m = re.exec(this.#original)) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      const tokensAgree = tokens.every((t, i) => toE164(m!.groups?.[`t${i}`] ?? "", this.#rule.country_code) === this.#tokens.get(t));
      if (tokensAgree) out.push({ char_start: m.index, char_end: m.index + m[0].length });
      re.lastIndex = m.index + 1; // overlapping occurrences count too
    }
    return out;
  }

  /**
   * The first occurrence not yet used by this kind of excerpt; when every one is used, the first
   * (two transactions may share "yesterday"). Null when the excerpt isn't in the message.
   */
  locate(excerpt: string, kind: string): CharLocator | null {
    const all = this.occurrences(excerpt);
    if (all.length === 0) return null;
    const used = this.#used.get(kind) ?? new Set<number>();
    this.#used.set(kind, used);
    const pick = all.find((o) => !used.has(o.char_start)) ?? all[0]!;
    used.add(pick.char_start);
    return pick;
  }
}

/** One-shot form: the first occurrence of `excerpt` in `original`, or null. */
export function locateExcerpt(original: string, excerpt: string, rule: PhonePattern, tokens: PhoneTokenMap): CharLocator | null {
  return new ExcerptLocator(original, rule, tokens).locate(excerpt, "any");
}

/** The smallest span that covers every located excerpt; null when none was located. */
export function spanOf(locators: readonly (CharLocator | null)[]): CharLocator | null {
  const found = locators.filter((l): l is CharLocator => l !== null);
  if (found.length === 0) return null;
  return { char_start: Math.min(...found.map((l) => l.char_start)), char_end: Math.max(...found.map((l) => l.char_end)) };
}
