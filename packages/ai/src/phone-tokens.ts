// Phone-number tokenisation before any text leaves our servers (aip §5.4, ADR-0012 §5, SEC-35,
// invariant 12). Every match of the country pack's MSISDN pattern becomes «P1», «P2», …, one token
// per distinct number (by E.164), stable across every page of one document. The map stays in
// worker memory only: it is never logged, stored or sent; B16/B20 resolve tokens to phone_hash.

/** The fields of a country pack's MsisdnRule that tokenising needs. */
export interface PhonePattern {
  /** Digits only, without "+", e.g. "256". */
  country_code: string;
  /** JS regex source, applied with the "g" flag. */
  pattern: string;
}

/** Token → E.164 number ("+256772123456"). In memory only. */
export type PhoneTokenMap = ReadonlyMap<string, string>;

const TOKEN = /^«P[1-9][0-9]*»$/;

export function isPhoneToken(s: string): boolean {
  return TOKEN.test(s);
}

/** A matched phone in E.164. The pattern only matches "0…" (trunk prefix) or "+cc…"/"cc…" (international) forms. */
export function toE164(raw: string, countryCode: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.startsWith("0") ? `+${countryCode}${digits.slice(1)}` : `+${digits}`;
}

/** One tokeniser per document, so the same number on two pages gets the same token. */
export class PhoneTokeniser {
  readonly #re: RegExp;
  readonly #cc: string;
  readonly #byNumber = new Map<string, string>();
  readonly #map = new Map<string, string>();

  constructor(rule: PhonePattern) {
    if (!/^[1-9][0-9]{0,2}$/.test(rule.country_code)) throw new RangeError("country_code must be 1–3 digits");
    this.#cc = rule.country_code;
    this.#re = new RegExp(rule.pattern, "g");
  }

  get map(): PhoneTokenMap {
    return this.#map;
  }

  #e164(raw: string): string {
    return toE164(raw, this.#cc);
  }

  /**
   * Returns the text with every phone number replaced by its token. Guillemets already in the
   * text become "<<" / ">>" first, so a document can't forge a token that maps to a real number.
   */
  tokenise(text: string): string {
    const safe = text.replace(/«/g, "<<").replace(/»/g, ">>");
    return safe.replace(this.#re, (match) => {
      const e164 = this.#e164(match);
      let token = this.#byNumber.get(e164);
      if (!token) {
        token = `«P${this.#byNumber.size + 1}»`;
        this.#byNumber.set(e164, token);
        this.#map.set(token, e164);
      }
      return token;
    });
  }
}

export function tokenisePhones(text: string, rule: PhonePattern): { text: string; map: PhoneTokenMap } {
  const t = new PhoneTokeniser(rule);
  return { text: t.tokenise(text), map: t.map };
}
