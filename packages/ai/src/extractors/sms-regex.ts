// sms_regex@1.0.0: forwarded MoMo SMS read by country-pack patterns, with no model call (aip §4.3).
// Patterns are dated pack data, never code (invariant 14); ug/sms-patterns.json is empty until Q35.
// Amounts go through parseTypedAmount (invariant 3). An unknown SMS returns null and goes to text_llm.
import { parseTypedAmount } from "@kitabo/domain";
import { z } from "zod";
import type { PhoneTokeniser } from "../phone-tokens.ts";
import { withReview, type TextCandidate, type TextReviewReason } from "./text-types.ts";

export const SMS_REGEX_EXTRACTOR = { id: "sms_regex", version: "1.0.0" } as const;
const EXTRACTOR_VERSION = `${SMS_REGEX_EXTRACTOR.id}@${SMS_REGEX_EXTRACTOR.version}`;

const GROUPS = ["amount", "external_ref", "counterparty", "phone", "fee", "balance", "occurred"] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const patternSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9_]{1,64}$/),
  provider: z.string().min(1),
  regex: z.string().min(1).max(2000),
  direction: z.enum(["in", "out"]),
  source: z.string().min(1),
  checked: z.string().regex(ISO_DATE),
  verified: z.boolean(),
});
const setSchema = z.strictObject({
  checked: z.string().regex(ISO_DATE),
  source: z.string().min(1),
  patterns: z.array(patternSchema),
});

export interface CompiledSmsPattern {
  id: string;
  provider: string;
  direction: "in" | "out";
  re: RegExp;
}

export class SmsPatternError extends Error {
  override name = "SmsPatternError";
}

/** Validates a country pack's SMS patterns: shape (Zod), unique ids, a compiling regex, an `amount` group and no unknown groups. */
export function validateSmsPatterns(raw: unknown): CompiledSmsPattern[] {
  const parsed = setSchema.safeParse(raw);
  if (!parsed.success) throw new SmsPatternError(`bad SMS pattern set: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  const seen = new Set<string>();
  return parsed.data.patterns.map((p) => {
    if (seen.has(p.id)) throw new SmsPatternError(`duplicate SMS pattern id: ${p.id}`);
    seen.add(p.id);
    let re: RegExp;
    let groups: string[];
    try {
      re = new RegExp(p.regex, "u");
      // An empty alternative always matches "", which lists every named group of the pattern.
      groups = Object.keys(new RegExp(`(?:${p.regex})|`, "u").exec("")?.groups ?? {});
    } catch {
      throw new SmsPatternError(`SMS pattern ${p.id}: regex does not compile`);
    }
    if (!groups.includes("amount")) throw new SmsPatternError(`SMS pattern ${p.id}: no (?<amount>…) group`);
    const unknown = groups.filter((g) => !(GROUPS as readonly string[]).includes(g));
    if (unknown.length > 0) throw new SmsPatternError(`SMS pattern ${p.id}: unknown groups ${unknown.join(", ")}`);
    return { id: p.id, provider: p.provider, direction: p.direction, re };
  });
}

export interface SmsRegexOptions {
  exponent: number;
  businessDate: string;
  /** Shared with the rest of the message's handling, so one number gets one token. */
  tokeniser: PhoneTokeniser;
}

export interface SmsMatch {
  patternId: string;
  candidates: TextCandidate[];
}

const clean = (s: string | undefined): string | null => {
  const t = s?.trim();
  return t ? t : null;
};

/** The first pattern that matches gives one candidate; no match → null (the caller tries text_llm). */
export function smsRegex(text: string, patterns: readonly CompiledSmsPattern[], opts: SmsRegexOptions): SmsMatch | null {
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (!m) continue;
    const g = m.groups ?? {};
    const reasons: TextReviewReason[] = [];

    const amountText = clean(g["amount"]) ?? "";
    const amount = parseTypedAmount(amountText, opts.exponent);
    if (!amount.ok) reasons.push(amount.reason === "no_numerals" ? "amount_not_code_checked" : "amount_unparsed");

    const optional = (groupText: string | null, reason: TextReviewReason): bigint | null => {
      if (groupText === null) return null;
      const r = parseTypedAmount(groupText, opts.exponent);
      if (r.ok) return r.minor;
      reasons.push(reason);
      return null;
    };
    const feeText = clean(g["fee"]);
    const balanceText = clean(g["balance"]);
    const feeMinor = optional(feeText, "fee_unparsed");
    const balanceMinor = optional(balanceText, "balance_unparsed");

    const occurredText = clean(g["occurred"]);
    if (occurredText !== null) reasons.push("date_not_code_checked");

    const phone = clean(g["phone"]);
    const phoneToken = phone === null ? null : opts.tokeniser.tokenise(phone);
    const counterparty = clean(g["counterparty"]);

    return {
      patternId: p.id,
      candidates: [
        {
          amount_text: amountText,
          amount_minor: amount.ok ? amount.minor : null,
          model_amount_minor: null,
          direction: p.direction,
          occurred_text: occurredText,
          business_date: opts.businessDate,
          time_known: false,
          counterparty: { name: counterparty, phone_token: phoneToken },
          description: p.provider,
          external_ref: clean(g["external_ref"]),
          fee_text: feeText,
          fee_minor: feeMinor,
          balance_after_text: balanceText,
          balance_after_minor: balanceMinor,
          locator: { char_start: m.index, char_end: m.index + m[0].length },
          extractor_version: EXTRACTOR_VERSION,
          prompt_version: null,
          ...withReview(reasons),
        },
      ],
    };
  }
  return null;
}
