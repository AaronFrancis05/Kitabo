// sms_regex@1.2.0: forwarded MoMo SMS read by country-pack patterns, with no model call (aip §4.3).
// v1.2.0 (MTN + Airtel money-in, V76): MTN and Airtel date layouts, `clock_trusted` per pattern, and a phone
// the tokeniser doesn't recognise is dropped (never kept raw, invariant 12); a bare 9-digit 7… gets its 0.
// Patterns and notices are dated pack data, never code (invariant 14). Every pattern matches the whole
// trimmed message (^…$), so text the regex didn't read can't ride along (invariant 10). The currency
// comes from the SMS and the pack's table, never a default (invariant 3); the fee stays apart (invariant 6).
import { addDays, parseBusinessDate, parseTypedAmount, type BusinessDate, type CurrencyUnit } from "@kitabo/domain";
import type { SmsNoticeReason, SmsOccurredFormat } from "@kitabo/country-packs";
import { z } from "zod";
import type { PhoneTokeniser } from "../phone-tokens.ts";
import { MAX_FUTURE_DAYS, MAX_PAST_DAYS, withReview, type TextCandidate, type TextReviewReason } from "./text-types.ts";

export const SMS_REGEX_EXTRACTOR = { id: "sms_regex", version: "1.2.0" } as const;
const EXTRACTOR_VERSION = `${SMS_REGEX_EXTRACTOR.id}@${SMS_REGEX_EXTRACTOR.version}`;

const REQUIRED_GROUPS = ["amount", "currency"] as const;
const GROUPS = [...REQUIRED_GROUPS, "external_ref", "counterparty", "phone", "fee", "balance", "occurred"] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const OCCURRED_FORMATS = ["DD-MM-YYYY HH:mm", "YYYY-MM-DD HH:mm:ss", "DD-MMMM-YYYY HH:mm"] as const satisfies readonly SmsOccurredFormat[];
type OccurredFormat = (typeof OCCURRED_FORMATS)[number];
const TOKEN = /^«P\d+»$/;
const NOTICE_REASONS = ["loan_reminder", "loan_notice", "limit_change", "advert", "failed_payment"] as const satisfies readonly SmsNoticeReason[];

const dated = {
  id: z.string().regex(/^[a-z0-9_]{1,64}$/),
  provider: z.string().regex(/^[a-z0-9_]{1,40}$/),
  regex: z.string().min(1).max(2000),
  source: z.string().min(1),
  checked: z.string().regex(ISO_DATE),
  verified: z.boolean(),
};
const patternSchema = z.strictObject({
  ...dated,
  direction: z.enum(["in", "out"]),
  kind_hint: z.enum(["transfer"]).nullable(),
  occurred_format: z.enum(OCCURRED_FORMATS).nullable(),
  clock_trusted: z.boolean(),
});
const noticeSchema = z.strictObject({ ...dated, reason: z.enum(NOTICE_REASONS) });
const setSchema = z.strictObject({
  checked: z.string().regex(ISO_DATE),
  source: z.string().min(1),
  patterns: z.array(patternSchema),
  notices: z.array(noticeSchema),
});

export interface CompiledSmsPattern {
  id: string;
  provider: string;
  direction: "in" | "out";
  kindHint: "transfer" | null;
  occurredFormat: OccurredFormat | null;
  clockTrusted: boolean;
  re: RegExp;
}

export interface CompiledSmsNotice {
  id: string;
  provider: string;
  reason: SmsNoticeReason;
  re: RegExp;
}

export interface CompiledSmsPack {
  patterns: CompiledSmsPattern[];
  notices: CompiledSmsNotice[];
}

export class SmsPatternError extends Error {
  override name = "SmsPatternError";
}

/** `^…$` in the source, then compiled wrapped as `^(?:…)$`, so a top-level `a|b` can't escape the anchors. */
function compileAnchored(id: string, source: string): { re: RegExp; groups: string[] } {
  if (!source.startsWith("^") || !source.endsWith("$") || source.endsWith("\\$")) {
    throw new SmsPatternError(`SMS pattern ${id}: not anchored to the whole message (^…$)`);
  }
  try {
    const re = new RegExp(`^(?:${source})$`, "u");
    // An empty alternative always matches "", which lists every named group of the pattern.
    const groups = Object.keys(new RegExp(`(?:${source})|`, "u").exec("")?.groups ?? {});
    return { re, groups };
  } catch {
    throw new SmsPatternError(`SMS pattern ${id}: regex does not compile`);
  }
}

/**
 * Validates a country pack's SMS set: shape (Zod), ids unique across patterns and notices, each regex
 * compiles and is anchored; a pattern has `amount` + `currency`, no unknown group, and `occurred_format`
 * exactly when it has an `occurred` group; a notice has no named groups.
 */
export function validateSmsPatterns(raw: unknown): CompiledSmsPack {
  const parsed = setSchema.safeParse(raw);
  if (!parsed.success) throw new SmsPatternError(`bad SMS pattern set: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  const seen = new Set<string>();
  const claim = (id: string) => {
    if (seen.has(id)) throw new SmsPatternError(`duplicate SMS pattern id: ${id}`);
    seen.add(id);
  };

  const patterns = parsed.data.patterns.map((p): CompiledSmsPattern => {
    claim(p.id);
    const { re, groups } = compileAnchored(p.id, p.regex);
    const missing = REQUIRED_GROUPS.filter((g) => !groups.includes(g));
    if (missing.length > 0) throw new SmsPatternError(`SMS pattern ${p.id}: no ${missing.map((g) => `(?<${g}>…)`).join(", ")} group`);
    const unknown = groups.filter((g) => !(GROUPS as readonly string[]).includes(g));
    if (unknown.length > 0) throw new SmsPatternError(`SMS pattern ${p.id}: unknown groups ${unknown.join(", ")}`);
    if (groups.includes("occurred") !== (p.occurred_format !== null)) {
      throw new SmsPatternError(`SMS pattern ${p.id}: occurred_format must be set exactly when there is an (?<occurred>…) group`);
    }
    return {
      id: p.id, provider: p.provider, direction: p.direction, kindHint: p.kind_hint, occurredFormat: p.occurred_format,
      clockTrusted: p.clock_trusted, re,
    };
  });

  const notices = parsed.data.notices.map((n): CompiledSmsNotice => {
    claim(n.id);
    const { re, groups } = compileAnchored(n.id, n.regex);
    if (groups.length > 0) throw new SmsPatternError(`SMS notice ${n.id}: a notice captures no groups (${groups.join(", ")})`);
    return { id: n.id, provider: n.provider, reason: n.reason, re };
  });

  return { patterns, notices };
}

export interface SmsRegexOptions {
  /** The country pack's currency table (code + exponent). */
  currencies: readonly CurrencyUnit[];
  /** The Kampala business date the message arrived, `YYYY-MM-DD`. */
  businessDate: string;
  /** Shared with the rest of the message's handling, so one number gets one token. */
  tokeniser: PhoneTokeniser;
}

export interface SmsMatch {
  patternId: string;
  candidates: TextCandidate[];
}

export interface SmsNoticeMatch {
  patternId: string;
  reason: SmsNoticeReason;
}

const clean = (s: string | undefined): string | null => {
  const t = s?.trim();
  return t ? t : null;
};

/** The message without surrounding whitespace, and where it starts in the original (for the locator). */
function body(text: string): { s: string; offset: number } {
  const start = text.length - text.trimStart().length;
  return { s: text.trim(), offset: start };
}

const SMS_DATE: Record<OccurredFormat, RegExp> = {
  "DD-MM-YYYY HH:mm": /^(?<d>\d{2})-(?<m>\d{2})-(?<y>\d{4}) (?<hh>\d{2}):(?<mm>\d{2})$/,
  "YYYY-MM-DD HH:mm:ss": /^(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2}) (?<hh>\d{2}):(?<mm>\d{2}):(?<ss>\d{2})$/,
  "DD-MMMM-YYYY HH:mm": /^(?<d>\d{2})-(?<month>[A-Z][a-z]{2,8})-(?<y>\d{4}) (?<hh>\d{2}):(?<mm>\d{2})$/,
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Strict parse of a printed SMS date; null when it isn't a real date and time in the declared format. */
export function parseSmsDate(text: string, format: OccurredFormat): { date: BusinessDate; hour: number; minute: number } | null {
  const g = SMS_DATE[format].exec(text)?.groups;
  if (!g) return null;
  const hour = Number(g["hh"]);
  const minute = Number(g["mm"]);
  if (hour > 23 || minute > 59 || Number(g["ss"] ?? 0) > 59) return null;
  let month = g["m"];
  if (g["month"] !== undefined) {
    const i = MONTHS.indexOf(g["month"]);
    if (i < 0) return null;
    month = String(i + 1).padStart(2, "0");
  }
  try {
    return { date: parseBusinessDate(`${g["y"]}-${month}-${g["d"]}`), hour, minute };
  } catch {
    return null;
  }
}

/**
 * The SMS's own date, bounded like text_llm's (aip §7.3). Where the pattern's clock isn't trusted
 * (AirtelCard runs about 1 hour behind the phone, Q37), a time within 1 hour of midnight flags the day.
 */
function smsDate(text: string, format: OccurredFormat, clockTrusted: boolean, today: BusinessDate, reasons: TextReviewReason[]): BusinessDate {
  const d = parseSmsDate(text, format);
  if (d === null) {
    reasons.push("date_invalid");
    return today;
  }
  if (d.date > addDays(today, MAX_FUTURE_DAYS)) reasons.push("date_in_future");
  else if (d.date < addDays(today, -MAX_PAST_DAYS)) reasons.push("date_older_than_90d");
  if (!clockTrusted && (d.hour === 23 || d.hour === 0)) reasons.push("date_near_midnight");
  return d.date;
}

/**
 * A phone group → its token, or null. Airtel can print a bare 9-digit `7…` number (V76), which gets its
 * national 0 first. A number the pack's MSISDN pattern doesn't recognise is dropped, never kept raw
 * (invariant 12): only a whole «Pn» token is returned.
 */
function tokenisePhone(phone: string | null, tokeniser: PhoneTokeniser): string | null {
  if (phone === null) return null;
  const token = tokeniser.tokenise(/^7\d{8}$/.test(phone) ? `0${phone}` : phone);
  return TOKEN.test(token) ? token : null;
}

/** The first transaction pattern that matches the whole message gives one candidate; none → null. */
export function smsRegex(text: string, patterns: readonly CompiledSmsPattern[], opts: SmsRegexOptions): SmsMatch | null {
  const { s, offset } = body(text);
  const today = parseBusinessDate(opts.businessDate);
  for (const p of patterns) {
    const m = p.re.exec(s);
    if (!m) continue;
    const g = m.groups ?? {};
    const reasons: TextReviewReason[] = [];

    const code = (clean(g["currency"]) ?? "").toUpperCase();
    const unit = opts.currencies.find((c) => c.code === code) ?? null;
    if (unit === null) reasons.push("currency_unknown");

    const amountText = clean(g["amount"]) ?? "";
    let amountMinor: bigint | null = null;
    if (unit !== null) {
      const amount = parseTypedAmount(amountText, unit.exponent);
      if (amount.ok) amountMinor = amount.minor;
      else reasons.push(amount.reason === "no_numerals" ? "amount_not_code_checked" : "amount_unparsed");
    }

    // Fee and balance share the amount's currency (\k<currency> in the pattern, or no code printed).
    // Unlike the amount, they may be zero ("Bal UGX 0"): the parse is otherwise just as strict.
    const optional = (groupText: string | null, reason: TextReviewReason): bigint | null => {
      if (groupText === null || unit === null) return null;
      const r = parseTypedAmount(groupText, unit.exponent);
      if (r.ok) return r.minor;
      if (r.reason === "zero") return 0n;
      reasons.push(reason);
      return null;
    };
    const feeText = clean(g["fee"]);
    const balanceText = clean(g["balance"]);
    const feeMinor = optional(feeText, "fee_unparsed");
    const balanceMinor = optional(balanceText, "balance_unparsed");

    const occurredText = clean(g["occurred"]);
    const date =
      occurredText !== null && p.occurredFormat !== null ? smsDate(occurredText, p.occurredFormat, p.clockTrusted, today, reasons) : today;

    const phoneToken = tokenisePhone(clean(g["phone"]), opts.tokeniser);
    const ref = clean(g["external_ref"])?.replace(/\D/g, "") ?? "";

    return {
      patternId: p.id,
      candidates: [
        {
          amount_text: amountText,
          amount_minor: amountMinor,
          currency: unit?.code ?? null,
          model_amount_minor: null,
          direction: p.direction,
          occurred_text: occurredText,
          business_date: date,
          date_source: occurredText !== null ? "sms" : "arrival",
          time_known: false,
          counterparty: { name: clean(g["counterparty"]), phone_token: phoneToken },
          description: p.provider,
          provider: p.provider,
          kind_hint: p.kindHint,
          external_ref: ref === "" ? null : ref,
          fee_text: feeText,
          fee_minor: feeMinor,
          balance_after_text: balanceText,
          balance_after_minor: balanceMinor,
          locator: { char_start: offset, char_end: offset + s.length },
          extractor_version: EXTRACTOR_VERSION,
          prompt_version: null,
          ...withReview(reasons),
        },
      ],
    };
  }
  return null;
}

/**
 * True when the whole message is one of the pack's SMS wordings (a transaction pattern or a notice). B20 uses it
 * to label a text source `sms_forward` rather than `text_message` (D7); it reads nothing out of the message.
 */
export function isPackSms(text: string, pack: CompiledSmsPack): boolean {
  const { s } = body(text);
  return pack.patterns.some((p) => p.re.test(s)) || pack.notices.some((n) => n.re.test(s));
}

/** A known no-money wording (reminder, limit change, advert, failed payment) matching the whole message; none → null. */
export function smsNotice(text: string, notices: readonly CompiledSmsNotice[]): SmsNoticeMatch | null {
  const { s } = body(text);
  const n = notices.find((x) => x.re.test(s));
  return n ? { patternId: n.id, reason: n.reason } : null;
}
