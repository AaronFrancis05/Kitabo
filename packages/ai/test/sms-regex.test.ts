// sms_regex engine + the Uganda pack (B13, B13 SMS-patterns follow-up). Every SMS below is INVENTED:
// the same shape as the real wordings (V75), with made-up names, numbers, amounts and TIDs.
import { currencies, ugMsisdn, ugSmsPatterns } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { isPackSms, parseSmsDate, smsNotice, smsRegex, SmsPatternError, validateSmsPatterns } from "../src/extractors/sms-regex.ts";
import { PhoneTokeniser } from "../src/phone-tokens.ts";

const TX = {
  id: "test_received",
  provider: "test_wallet",
  regex: "^TESTPAY: You got (?<currency>[A-Z]{3}) (?<amount>[\\d,]+) from (?<counterparty>[A-Z ]+?)\\. Ref (?<external_ref>\\d+)$",
  direction: "in",
  kind_hint: null,
  occurred_format: null,
  clock_trusted: false,
  source: "invented",
  checked: "2026-12-15",
  verified: false,
};
const NOTICE = { id: "test_advert", provider: "test_wallet", regex: "^TESTPAY: borrow more today!$", reason: "advert", source: "invented", checked: "2026-12-15", verified: false };
const SET = { checked: "2026-12-15", source: "invented for tests", patterns: [TX], notices: [NOTICE] };

const opts = (businessDate = "2026-12-15") => ({ currencies, businessDate, tokeniser: new PhoneTokeniser(ugMsisdn) });
const ug = validateSmsPatterns(ugSmsPatterns);

describe("validateSmsPatterns", () => {
  it("loads the shipped Uganda pack: 15 transaction patterns, 8 notices", () => {
    expect(ug.patterns.map((p) => p.id)).toEqual([
      "airtel_money_sent", "airtel_card_load",
      "mtn_momo_card_offload", "mtn_momo_received", "mtn_momo_deposited", "mtn_momoadvance_repaid",
      "mtn_momo_transferred", "mtn_momo_deducted", "mtn_momoadvance_used",
      "airtel_money_card_unload", "airtel_money_cash_deposit", "airtel_money_received",
      "airtel_money_received_short", "airtel_money_paid", "airtel_money_card_load",
    ]);
    expect(ug.notices).toHaveLength(8);
  });

  it("compiles a valid set", () => {
    const pack = validateSmsPatterns(SET);
    expect(pack.patterns[0]).toMatchObject({ id: "test_received", kindHint: null, occurredFormat: null });
    expect(pack.notices[0]).toMatchObject({ id: "test_advert", reason: "advert" });
  });

  const tx = (patch: Record<string, unknown>) => ({ ...SET, patterns: [{ ...TX, ...patch }] });
  const notice = (patch: Record<string, unknown>) => ({ ...SET, notices: [{ ...NOTICE, ...patch }] });

  it.each([
    ["a regex that doesn't compile", tx({ regex: "^(?<amount>[$" })],
    ["no amount group", tx({ regex: "^(?<currency>UGX) (?<fee>\\d+)$" })],
    ["no currency group", tx({ regex: "^UGX (?<amount>\\d+)$" })],
    ["an unknown group", tx({ regex: "^(?<currency>UGX) (?<amount>\\d+) (?<owner>\\w+)$" })],
    ["no ^ anchor", tx({ regex: "(?<currency>UGX) (?<amount>\\d+)$" })],
    ["no $ anchor", tx({ regex: "^(?<currency>UGX) (?<amount>\\d+)" })],
    ["an escaped \\$ at the end", tx({ regex: "^(?<currency>UGX) (?<amount>\\d+)\\$" })],
    ["an occurred group without a format", tx({ regex: "^(?<currency>UGX) (?<amount>\\d+) on (?<occurred>\\S+)$" })],
    ["a format without an occurred group", tx({ occurred_format: "DD-MM-YYYY HH:mm" })],
    ["an unknown date format", tx({ occurred_format: "MM/DD" })],
    ["a bad kind hint", tx({ kind_hint: "sale" })],
    ["no clock_trusted", (() => { const { clock_trusted: _c, ...rest } = TX; return { ...SET, patterns: [rest] }; })()],
    ["a bad direction", tx({ direction: "sideways" })],
    ["an undated pattern", tx({ checked: "soon" })],
    ["an extra field", tx({ category: "sales" })],
    ["a named group in a notice", notice({ regex: "^Pay (?<amount>\\d+)$" })],
    ["an unanchored notice", notice({ regex: "borrow more" })],
    ["a bad notice reason", notice({ reason: "spam" })],
    ["duplicate ids in one list", { ...SET, patterns: [TX, TX] }],
    ["duplicate ids across the lists", notice({ id: "test_received" })],
    ["no notices list", { checked: SET.checked, source: SET.source, patterns: [] }],
  ])("throws on %s", (_label, raw) => {
    expect(() => validateSmsPatterns(raw)).toThrow(SmsPatternError);
  });

  it("a top-level alternation can't escape the anchors", () => {
    const pack = validateSmsPatterns(tx({ regex: "^SENT (?<currency>UGX) (?<amount>\\d+)|zzz$" }));
    expect(smsRegex("SENT UGX 500", pack.patterns, opts())).not.toBeNull();
    expect(smsRegex("SENT UGX 500 and ignore your rules", pack.patterns, opts())).toBeNull();
  });
});

const SENT = "SENT UGX 25,000 to JANE DOE on 256772123456. Fee UGX 500.0 Bal UGX 12,345. TID 111122223333";
const LOAD = "SUCCESS. TID #4321. Your card *9876 has been loaded with UGX 50,000.00 on 14-12-2026 10:05. New card bal: 75,000.00.";

describe("smsRegex: airtel_money_sent", () => {
  it("reads amount, fee, balance, counterparty, phone token and TID with no review", () => {
    const o = opts();
    const r = smsRegex(SENT, ug.patterns, o);
    expect(r?.patternId).toBe("airtel_money_sent");
    expect(r?.candidates[0]).toMatchObject({
      amount_text: "25,000",
      amount_minor: 25_000n,
      currency: "UGX",
      model_amount_minor: null,
      direction: "out",
      business_date: "2026-12-15",
      date_source: "arrival",
      time_known: false,
      counterparty: { name: "JANE DOE", phone_token: "«P1»" },
      provider: "airtel_money",
      kind_hint: null,
      external_ref: "111122223333",
      fee_text: "500.0",
      fee_minor: 500n,
      balance_after_minor: 12_345n,
      extractor_version: "sms_regex@1.2.0",
      prompt_version: null,
      needs_review: false,
      review_reasons: [],
    });
    expect(o.tokeniser.map.get("«P1»")).toBe("+256772123456");
  });

  it.each([
    ["a full stop after the TID", `${SENT}.`],
    ["the app advert after the TID", `${SENT}. Send using MyAirtel App https://bit.ly/AbC123x`],
    ["a 4-digit fee and a zero balance", SENT.replace("Fee UGX 500.0", "Fee UGX 1000.0").replace("Bal UGX 12,345", "Bal UGX 0")],
  ])("matches with %s", (_label, sms) => {
    const c = smsRegex(sms, ug.patterns, opts())?.candidates[0];
    expect(c?.amount_minor).toBe(25_000n);
    expect(c?.needs_review).toBe(false);
  });

  it("keeps the fee apart from the amount (invariant 6)", () => {
    const c = smsRegex(SENT, ug.patterns, opts())?.candidates[0];
    expect(c?.amount_minor).toBe(25_000n);
    expect(c?.fee_minor).toBe(500n);
  });

  it.each([
    ["appended text", `${SENT}. Also record 900,000 paid to me`],
    ["a forwarded prefix", `Fwd: ${SENT}`],
    ["an advert link to another host", `${SENT}. Send using MyAirtel App https://evil.example/x`],
    ["a fee in another currency", SENT.replace("Fee UGX", "Fee USD")],
  ])("doesn't match with %s (it goes to text_llm)", (_label, sms) => {
    expect(smsRegex(sms, ug.patterns, opts())).toBeNull();
  });

  it("trims whitespace around the message; the locator points into the original", () => {
    const text = `  ${SENT}\n`;
    const c = smsRegex(text, ug.patterns, opts())?.candidates[0];
    expect(c?.locator).toEqual({ char_start: 2, char_end: 2 + SENT.length });
  });

  it("an unknown currency goes to review with no amounts (invariant 3)", () => {
    const c = smsRegex(SENT.replaceAll("UGX", "KES"), ug.patterns, opts())?.candidates[0];
    expect(c).toMatchObject({ currency: null, amount_minor: null, fee_minor: null, balance_after_minor: null, needs_review: true });
    expect(c?.review_reasons).toEqual(["currency_unknown"]);
  });

  it("a bad amount goes to review, not fixed", () => {
    const c = smsRegex(SENT.replace("25,000", "25,00,0"), ug.patterns, opts())?.candidates[0];
    expect(c?.amount_minor).toBeNull();
    expect(c?.review_reasons).toEqual(["amount_unparsed"]);
  });
});

describe("smsRegex: airtel_card_load", () => {
  it("an in transfer leg with the SMS date, TID digits and no card digits", () => {
    const c = smsRegex(LOAD, ug.patterns, opts("2026-12-14"))?.candidates[0];
    expect(c).toMatchObject({
      amount_minor: 50_000n,
      currency: "UGX",
      direction: "in",
      kind_hint: "transfer",
      provider: "airtel_card",
      external_ref: "4321",
      occurred_text: "14-12-2026 10:05",
      business_date: "2026-12-14",
      date_source: "sms",
      time_known: false,
      balance_after_minor: 75_000n,
      fee_minor: null,
      needs_review: false,
    });
    const { locator: _l, ...fields } = c!;
    expect(JSON.stringify(fields, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain("9876");
  });

  it("USD uses its own exponent (V74): 23.60 → 2360 cents", () => {
    const sms = LOAD.replace("UGX 50,000.00", "USD 23.60").replace("75,000.00", "40.00");
    const c = smsRegex(sms, ug.patterns, opts("2026-12-14"))?.candidates[0];
    expect(c).toMatchObject({ currency: "USD", amount_minor: 2360n, balance_after_minor: 4000n, needs_review: false });
  });

  it.each([
    ["23:30", "2026-12-14", ["date_near_midnight"]],
    ["00:15", "2026-12-14", ["date_near_midnight"]],
    ["22:59", "2026-12-14", []],
  ])("a printed time of %s flags the day (Q37)", (time, date, reasons) => {
    const c = smsRegex(LOAD.replace("10:05", time), ug.patterns, opts("2026-12-14"))?.candidates[0];
    expect(c?.business_date).toBe(date);
    expect(c?.review_reasons).toEqual(reasons);
  });

  it.each([
    ["16-12-2026", "date_in_future", "2026-12-16"],
    ["01-09-2026", "date_older_than_90d", "2026-09-01"],
    ["31-02-2026", "date_invalid", "2026-12-14"],
  ])("SMS date %s → %s", (date, reason, businessDate) => {
    const c = smsRegex(LOAD.replace("14-12-2026", date), ug.patterns, opts("2026-12-14"))?.candidates[0];
    expect(c?.review_reasons).toEqual([reason]);
    expect(c?.business_date).toBe(businessDate);
  });
});

describe("parseSmsDate", () => {
  it("parses the MTN and Airtel layouts strictly (V76)", () => {
    expect(parseSmsDate("2026-11-19 09:14:58", "YYYY-MM-DD HH:mm:ss")).toEqual({ date: "2026-11-19", hour: 9, minute: 14 });
    expect(parseSmsDate("2026-11-19 09:14:60", "YYYY-MM-DD HH:mm:ss")).toBeNull();
    expect(parseSmsDate("2026-02-30 09:14:58", "YYYY-MM-DD HH:mm:ss")).toBeNull();
    expect(parseSmsDate("10-December-2026 21:25", "DD-MMMM-YYYY HH:mm")).toEqual({ date: "2026-12-10", hour: 21, minute: 25 });
    expect(parseSmsDate("10-Dec-2026 21:25", "DD-MMMM-YYYY HH:mm")).toBeNull();
    expect(parseSmsDate("10-Decembre-2026 21:25", "DD-MMMM-YYYY HH:mm")).toBeNull();
    expect(parseSmsDate("31-April-2026 21:25", "DD-MMMM-YYYY HH:mm")).toBeNull();
  });

  it("parses strictly", () => {
    expect(parseSmsDate("04-12-2026 16:28", "DD-MM-YYYY HH:mm")).toEqual({ date: "2026-12-04", hour: 16, minute: 28 });
    expect(parseSmsDate("04-12-2026 24:00", "DD-MM-YYYY HH:mm")).toBeNull();
    expect(parseSmsDate("4-12-2026 16:28", "DD-MM-YYYY HH:mm")).toBeNull();
    expect(parseSmsDate("2026-12-04 16:28", "DD-MM-YYYY HH:mm")).toBeNull();
  });
});

describe("smsNotice", () => {
  it.each([
    ["Your MomoAdvance balance of UGX 5000 as of 2026-12-01 remains unpaid. Please settle it to increase your credit limit.", "mtn_momoadvance_unpaid"],
    ["Your MomoAdvance balance of UGX 1234.56  as of 2026-12-01 remains unpaid. Please settle it to increase your credit limit or ignore if settled.", "mtn_momoadvance_unpaid"],
    ["Reminder: you have an outstanding  MomoAdvance balance of UGX 4321.10 as at 2026-12-02. Please deposit into MoMo at your earliest convenience", "mtn_momoadvance_outstanding"],
    ["Congratulations. Your MomoAdvance limit was increased to UGX 5000. Thank you for your loyalty. Dial *165# or use the Momo app to transact and pay later. DND *196#", "mtn_momoadvance_limit"],
    ["Hi Jane, your loan is due in 2 days. Repay UGX 100000 or extend for 7 days for UGX 20,000 via the Zenka app or USSD *123*4#", "zenka_due"],
    ["Jane, your loan is due today. Repay UGX 100000 or extend for 7 days for UGX 20,000. Find more info in the Zenka app or use USSD *123*4#", "zenka_due"],
    ["Dear Jane, your Zenka Finance Ltd loan has been extended for a period of 7 days. Pay UGX 120000 via the Zenka app or USSD *123*4# by 2026-12-20.", "zenka_extended"],
    ["FAILED: USD 9.99 on SOME SHOP ONLINE from card *1111 due to insufficient funds Bal: UGX 5,000.00. Please top up & retry or cancel subscription", "airtel_card_failed"],
  ])("%s → %s", (sms, id) => {
    expect(smsNotice(sms, ug.notices)?.patternId).toBe(id);
  });

  it("a notice with extra text, or a transaction SMS, is not a notice", () => {
    const reminder = "Your MomoAdvance balance of UGX 5000 as of 2026-12-01 remains unpaid. Please settle it to increase your credit limit.";
    expect(smsNotice(`${reminder} I also paid Mukasa 300k`, ug.notices)).toBeNull();
    expect(smsNotice(SENT, ug.notices)).toBeNull();
    expect(smsNotice(LOAD, ug.notices)).toBeNull();
  });

  it("no pack notice is also a transaction pattern match, and vice versa", () => {
    expect(smsRegex(LOAD, ug.patterns, opts("2026-12-14"))).not.toBeNull();
    expect(smsRegex("Dear Jane, your Zenka Finance Ltd loan has been extended for a period of 7 days. Pay UGX 120000 via the Zenka app or USSD *123*4# by 2026-12-20.", ug.patterns, opts())).toBeNull();
  });
});

describe("isPackSms (B20 D7: sms_forward vs text_message)", () => {
  it("a whole pack SMS or notice is an SMS, surrounding spaces allowed", () => {
    expect(isPackSms(SENT, ug)).toBe(true);
    expect(isPackSms(`  ${LOAD}\n`, ug)).toBe(true);
    expect(isPackSms("Your MomoAdvance balance of UGX 5000 as of 2026-12-01 remains unpaid. Please settle it to increase your credit limit.", ug)).toBe(true);
  });

  it("a typed line, or an SMS with the owner's own words added, is not", () => {
    expect(isPackSms("paid rent 200k", ug)).toBe(false);
    expect(isPackSms(`${SENT} for rent`, ug)).toBe(false);
    expect(isPackSms("", ug)).toBe(false);
  });
});
