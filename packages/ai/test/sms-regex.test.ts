// sms_regex engine (B13 steps 2–3). The pattern and SMS below are INVENTED test data: they claim
// nothing about real MTN or Airtel formats (Q35).
import { ugMsisdn, ugSmsPatterns } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { PhoneTokeniser } from "../src/phone-tokens.ts";
import { smsRegex, SmsPatternError, validateSmsPatterns } from "../src/extractors/sms-regex.ts";

const INVENTED = {
  checked: "2026-12-15",
  source: "invented for tests",
  patterns: [
    {
      id: "test_received",
      provider: "test_wallet",
      regex:
        "TESTPAY: You got UGX (?<amount>[\\d,]+) from (?<counterparty>[A-Z ]+?) \\((?<phone>\\+?\\d+)\\)\\. Fee (?<fee>[\\d,]+)\\. Bal (?<balance>[\\d,]+)\\. Ref (?<external_ref>[A-Z0-9]+)",
      direction: "in",
      source: "invented",
      checked: "2026-12-15",
      verified: false,
    },
  ],
};

const opts = () => ({ exponent: 0, businessDate: "2026-12-15", tokeniser: new PhoneTokeniser(ugMsisdn) });

describe("validateSmsPatterns", () => {
  it("loads the shipped (empty) Uganda pack", () => {
    expect(validateSmsPatterns(ugSmsPatterns)).toEqual([]);
  });

  it("compiles a valid pattern", () => {
    const [p] = validateSmsPatterns(INVENTED);
    expect(p?.id).toBe("test_received");
    expect(p?.re).toBeInstanceOf(RegExp);
  });

  const variant = (patch: Record<string, unknown>) => ({ ...INVENTED, patterns: [{ ...INVENTED.patterns[0], ...patch }] });

  it.each([
    ["a regex that doesn't compile", variant({ regex: "(?<amount>[" })],
    ["no amount group", variant({ regex: "(?<fee>\\d+)" })],
    ["an unknown group", variant({ regex: "(?<amount>\\d+) (?<owner>\\w+)" })],
    ["a bad direction", variant({ direction: "sideways" })],
    ["an undated pattern", variant({ checked: "soon" })],
    ["an extra field", variant({ category: "sales" })],
    ["duplicate ids", { ...INVENTED, patterns: [INVENTED.patterns[0], INVENTED.patterns[0]] }],
    ["a missing top-level date", { source: "x", patterns: [] }],
  ])("throws on %s", (_label, raw) => {
    expect(() => validateSmsPatterns(raw)).toThrow(SmsPatternError);
  });
});

describe("smsRegex", () => {
  const patterns = validateSmsPatterns(INVENTED);
  const sms = "TESTPAY: You got UGX 45,000 from JANE DOE (0772123456). Fee 500. Bal 1,250,000. Ref AB12CD";

  it("extracts a matching SMS with code-parsed amounts and no review", () => {
    const o = opts();
    const r = smsRegex(sms, patterns, o);
    expect(r?.patternId).toBe("test_received");
    const c = r?.candidates[0];
    expect(c).toMatchObject({
      amount_text: "45,000",
      amount_minor: 45_000n,
      model_amount_minor: null,
      direction: "in",
      business_date: "2026-12-15",
      time_known: false,
      counterparty: { name: "JANE DOE", phone_token: "«P1»" },
      external_ref: "AB12CD",
      fee_minor: 500n,
      balance_after_minor: 1_250_000n,
      extractor_version: "sms_regex@1.0.0",
      prompt_version: null,
      needs_review: false,
      review_reasons: [],
    });
    expect(o.tokeniser.map.get("«P1»")).toBe("+256772123456");
  });

  it("the locator spans the match", () => {
    const prefix = "Fwd: ";
    const c = smsRegex(prefix + sms, patterns, opts())?.candidates[0];
    expect(c?.locator).toEqual({ char_start: prefix.length, char_end: prefix.length + sms.length });
    expect((prefix + sms).slice(c!.locator!.char_start, c!.locator!.char_end)).toBe(sms);
  });

  it("returns null when nothing matches", () => {
    expect(smsRegex("paid Mukasa 300k for sugar", patterns, opts())).toBeNull();
    expect(smsRegex(sms, [], opts())).toBeNull();
  });

  it("a bad amount goes to review, not fixed", () => {
    const c = smsRegex(sms.replace("45,000", "45,00,0"), patterns, opts())?.candidates[0];
    expect(c?.amount_minor).toBeNull();
    expect(c?.needs_review).toBe(true);
    expect(c?.review_reasons).toContain("amount_unparsed");
  });

  it("an SMS date can't be confirmed by code, so it goes to review", () => {
    const withDate = validateSmsPatterns({
      ...INVENTED,
      patterns: [{ ...INVENTED.patterns[0], regex: "TESTPAY (?<occurred>\\d\\d/\\d\\d) UGX (?<amount>[\\d,]+)" }],
    });
    const c = smsRegex("TESTPAY 14/12 UGX 9,000", withDate, opts())?.candidates[0];
    expect(c?.occurred_text).toBe("14/12");
    expect(c?.review_reasons).toEqual(["date_not_code_checked"]);
  });
});
