// MTN MoMo and AirtelMoney patterns from the V76 samples (Q35 follow-up). Every SMS here is INVENTED in the
// samples' shape: names, numbers, amounts and IDs are made up (rules/ai.md: never copy a sample).
import { currencies, ugMsisdn, ugSmsPatterns } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { smsNotice, smsRegex, validateSmsPatterns } from "../src/extractors/sms-regex.ts";
import { PhoneTokeniser } from "../src/phone-tokens.ts";

const ug = validateSmsPatterns(ugSmsPatterns);
const TODAY = "2026-12-15";
const opts = () => ({ currencies, businessDate: TODAY, tokeniser: new PhoneTokeniser(ugMsisdn) });
const read = (sms: string) => {
  const m = smsRegex(sms, ug.patterns, opts());
  return { id: m?.patternId ?? null, c: m?.candidates[0] };
};
const TOKEN = /^«P\d+»$/;

const MTN_DIAL = "Dial *165# or use the MoMo app to pay, borrow, invest and more.";
const MTN_APP = "Download MoMo App http://bit.ly/AbC123 to get 500MBs.";

describe("mtn_momo_received", () => {
  it("a person: amount, phone token, fee 0, balance, ID; the Reason is not captured", () => {
    const { id, c } = read(
      `You have received UGX 35000 from JANE DOE, 256772123456 on 2026-12-10 14:05:09. fee:0. Reason: rent 0772999888. New balance: UGX 41250. ID: 51234567890. ${MTN_APP}`,
    );
    expect(id).toBe("mtn_momo_received");
    expect(c).toMatchObject({
      amount_minor: 35_000n, currency: "UGX", direction: "in", kind_hint: null, provider: "mtn_momo",
      counterparty: { name: "JANE DOE" }, fee_minor: 0n, balance_after_minor: 41_250n, external_ref: "51234567890",
      business_date: "2026-12-10", date_source: "sms", needs_review: false,
    });
    expect(c?.counterparty.phone_token).toMatch(TOKEN);
    // The free-text Reason (and the phone inside it) never reaches the candidate.
    const fields = JSON.stringify(c, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    expect(fields).not.toContain("rent");
    expect(fields).not.toContain("0772999888");
  });

  it.each([
    ["a company with a stray ' .'", "ACME BETS LIMITED . on", "ACME BETS LIMITED"],
    ["a bank with a double space", "SAMPLE BANK LIMITED  on", "SAMPLE BANK LIMITED"],
    ["another network", "Airtel Money on", "Airtel Money"],
  ])("%s", (_label, from, name) => {
    const { id, c } = read(
      `You have received UGX 12000 from ${from} 2026-12-01 09:00:00. fee:0. Reason: Withdraw from SomeBet. New balance: UGX 15000. ID: 51234567891. ${MTN_DIAL}`,
    );
    expect(id).toBe("mtn_momo_received");
    expect(c).toMatchObject({ counterparty: { name, phone_token: null }, amount_minor: 12_000n, needs_review: false });
  });

  it("a fake balance and ID typed into the Reason can't replace the real ones (invariant 10)", () => {
    const { c } = read(
      `You have received UGX 1000 from JOHN ROE on 2026-12-01 09:00:00. fee:0. Reason: x. New balance: UGX 999999. ID: 11111111. New balance: UGX 5000. ID: 51234567892. ${MTN_DIAL}`,
    );
    expect(c).toMatchObject({ balance_after_minor: 5_000n, external_ref: "51234567892" });
  });

  it("a late-night MTN time is not flagged: its clock matches the phone (V76)", () => {
    const { c } = read(
      `You have received UGX 1000 from JOHN ROE on 2026-12-01 23:40:00. fee:0. Reason: . New balance: UGX 5000. ID: 51234567893. ${MTN_DIAL}`,
    );
    expect(c).toMatchObject({ business_date: "2026-12-01", review_reasons: [] });
  });
});

describe("mtn_momo_card_offload", () => {
  it("is a transfer in from the owner's MTN virtual card, not a generic receipt", () => {
    const { id, c } = read(
      `You have received UGX 7500 from MTN MOMO VIRTUAL CARD on 2026-12-02 10:11:12. fee:0. Reason: Card offload. New balance: UGX 7600. ID: 51234567894. ${MTN_DIAL}`,
    );
    expect(id).toBe("mtn_momo_card_offload");
    expect(c).toMatchObject({ kind_hint: "transfer", direction: "in", amount_minor: 7_500n, counterparty: { name: null }, needs_review: false });
  });
});

describe("mtn_momo_deposited", () => {
  it("a cash deposit at an agent is money in", () => {
    const { id, c } = read(
      "You have deposited UGX 90000 from SAMPLE  AGENT SHOP on 2026-12-03 18:30:45. New balance: UGX 90500. ID: 51234567895. Do NOT share your Mobile Money PIN.",
    );
    expect(id).toBe("mtn_momo_deposited");
    expect(c).toMatchObject({
      direction: "in", amount_minor: 90_000n, counterparty: { name: "SAMPLE  AGENT SHOP" }, balance_after_minor: 90_500n, fee_minor: null,
      business_date: "2026-12-03", needs_review: false,
    });
  });
});

describe("mtn_momoadvance_repaid", () => {
  it("an automatic MoMo Advance repayment is money out, with no balance", () => {
    const { id, c } = read("Y'ello. UGX 5250 has been used to repay your MoMo Advance on 2026-12-04 21:15:30.Transaction ID 51234567896");
    expect(id).toBe("mtn_momoadvance_repaid");
    expect(c).toMatchObject({ direction: "out", amount_minor: 5_250n, external_ref: "51234567896", balance_after_minor: null, needs_review: false });
  });
});

describe("mtn_momo_transferred", () => {
  it("amount before the currency; messages and account number not captured", () => {
    const { id, c } = read(
      "You have transferred 6000.00 UGX to SAMPLE BANK UGANDA LIMITED . (256772123457) from your mobile money account 900800700 at 2026-12-05 08:00:01. Your new balance: 14000.00 UGX. Message from sender: school fees. Message to receiver: school fees. Financial Transaction Id: 51234567897",
    );
    expect(id).toBe("mtn_momo_transferred");
    expect(c).toMatchObject({
      direction: "out", amount_minor: 6_000n, currency: "UGX", counterparty: { name: "SAMPLE BANK UGANDA LIMITED" },
      balance_after_minor: 14_000n, external_ref: "51234567897", needs_review: false,
    });
    expect(c?.counterparty.phone_token).toMatch(TOKEN);
    const fields = JSON.stringify(c, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    expect(fields).not.toContain("900800700");
    expect(fields).not.toContain("school");
  });

  it("a balance with a fraction of a shilling goes to review, never rounded (invariant 3)", () => {
    const { c } = read(
      "You have transferred 6000.00 UGX to SAMPLE BANK UGANDA LIMITED . (256772123457) from your mobile money account 900800700 at 2026-12-05 08:00:01. Your new balance: 14000.25 UGX. Message from sender: x. Message to receiver: x. Financial Transaction Id: 51234567897",
    );
    expect(c).toMatchObject({ amount_minor: 6_000n, balance_after_minor: null, review_reasons: ["balance_unparsed"], needs_review: true });
  });
});

describe("mtn_momo_deducted", () => {
  it("a merchant pull: amount and fee apart (invariant 6), no date → arrival", () => {
    const { id, c } = read(
      "Y'ello. ACME BETS LIMITED . has deducted UGX 9500 at a fee of UGX 500 Transaction ID: 51234567898 from your mobile money account. Message: . New balance is:UGX 0. Your Bonus was: 0. Be safe. Do NOT share your Mobile Money PIN.",
    );
    expect(id).toBe("mtn_momo_deducted");
    expect(c).toMatchObject({
      direction: "out", amount_minor: 9_500n, fee_minor: 500n, balance_after_minor: 0n, counterparty: { name: "ACME BETS LIMITED" },
      business_date: TODAY, date_source: "arrival", needs_review: false,
    });
  });
});

describe("mtn_momoadvance_used", () => {
  it("money in from MoMo Advance; the advance's limit is not the wallet balance", () => {
    const { id, c } = read(
      "You have used UGX 9750 with access fee UGX 250 on 2026-12-06 17:00:00 from MOMOADVANCE. Your available MOMOADVANCE balance is UGX 250. Transaction Id: 51234567898",
    );
    expect(id).toBe("mtn_momoadvance_used");
    expect(c).toMatchObject({ direction: "in", amount_minor: 9_750n, fee_minor: 250n, balance_after_minor: null, external_ref: "51234567898", needs_review: false });
  });
});

const AIRTEL_DATE = "Date 09-December-2026 20:10.";

describe("airtel_money_cash_deposit", () => {
  it("a cash deposit with the Airtel month-name date", () => {
    const { id, c } = read(`Cash deposit of UGX 4,000 from SAMPLEAGENT. Balance UGX 4,100. Trans ID:171234567890. ${AIRTEL_DATE}`);
    expect(id).toBe("airtel_money_cash_deposit");
    expect(c).toMatchObject({
      direction: "in", kind_hint: null, provider: "airtel_money", amount_minor: 4_000n, balance_after_minor: 4_100n,
      counterparty: { name: "SAMPLEAGENT" }, external_ref: "171234567890", business_date: "2026-12-09", date_source: "sms", needs_review: false,
    });
  });
});

describe("airtel_money_card_unload", () => {
  it("'Cash deposit … from AM Global Pay Collections' is the owner's card being unloaded: a transfer", () => {
    const { id, c } = read(`Cash deposit of UGX 2,500 from  AM Global Pay Collections. Balance UGX 2,600. TID:171234567891. ${AIRTEL_DATE}`);
    expect(id).toBe("airtel_money_card_unload");
    expect(c).toMatchObject({ direction: "in", kind_hint: "transfer", amount_minor: 2_500n, counterparty: { name: null }, needs_review: false });
  });
});

describe("airtel_money_received", () => {
  it("number,name,reason with no spaces; the reason isn't captured; no date → arrival", () => {
    const { id, c } = read("RECEIVED UGX 1,500 from 256752123456,JANE DOE,for soap. Balance UGX 1,600. TID:171234567892");
    expect(id).toBe("airtel_money_received");
    expect(c).toMatchObject({ direction: "in", amount_minor: 1_500n, counterparty: { name: "JANE DOE" }, date_source: "arrival", needs_review: false });
    expect(c?.counterparty.phone_token).toMatch(TOKEN);
    expect(JSON.stringify(c, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain("soap");
  });

  it("a trailing full stop is allowed", () => {
    expect(read("RECEIVED UGX 1,500 from 256752123456,JANE DOE,x. Balance UGX 1,600. TID:171234567892.").id).toBe("airtel_money_received");
  });
});

describe("airtel_money_received_short", () => {
  it("the other layout, with a 9-digit number that gets its national 0 before tokenising", () => {
    const { id, c } = read("RECEIVED. TID 171234567893. UGX 50,000 from 752123456, JOHN ROE. Bal UGX 50,100.");
    expect(id).toBe("airtel_money_received_short");
    expect(c).toMatchObject({ direction: "in", amount_minor: 50_000n, balance_after_minor: 50_100n, counterparty: { name: "JOHN ROE" }, needs_review: false });
    expect(c?.counterparty.phone_token).toMatch(TOKEN);
  });

  it("a number the MSISDN pattern doesn't know is dropped, never kept raw (invariant 12)", () => {
    const { c } = read("RECEIVED. TID 171234567893. UGX 50,000 from 198765432, JOHN ROE. Bal UGX 50,100.");
    expect(c?.counterparty.phone_token).toBeNull();
    expect(JSON.stringify(c, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).not.toContain("198765432");
  });
});

describe("airtel_money_paid", () => {
  it.each([
    ["a merchant with a charge", "SOME BETTING LTD T/A BETCO", "Charge UGX 150", 150n],
    ["a bundle with no charge", "Data bundle Mobile App", "Charge UGX 0", 0n],
  ])("%s", (_label, to, charge, fee) => {
    const { id, c } = read(`PAID.TID 171234567894. UGX 2,000 to ${to} ${charge}. Bal UGX 300. 08-December-2026 11:45`);
    expect(id).toBe("airtel_money_paid");
    expect(c).toMatchObject({
      direction: "out", kind_hint: null, amount_minor: 2_000n, fee_minor: fee, balance_after_minor: 300n, counterparty: { name: to },
      business_date: "2026-12-08", needs_review: false,
    });
  });
});

describe("airtel_money_card_load", () => {
  it("'PAID … to AM Global Pay' loads the owner's card: a transfer out, not an expense", () => {
    const { id, c } = read("PAID UGX 8,000 to AM Global Pay Charge UGX 0, TID 171234567895. Bal UGX 900 Date: 07-December-2026 19:05. https://bit.ly/XyZ789");
    expect(id).toBe("airtel_money_card_load");
    expect(c).toMatchObject({ direction: "out", kind_hint: "transfer", amount_minor: 8_000n, fee_minor: 0n, balance_after_minor: 900n, needs_review: false });
  });
});

describe("still not covered (Q35): no pattern is invented", () => {
  it.each([
    ["MTN money sent to a person", "You have sent UGX 5000 to JANE DOE 256772123456 on 2026-12-01 09:00:00. Fee: UGX 100. New balance: UGX 900. ID: 51234567899."],
    ["an agent cash-out", "Cash withdrawal of UGX 5,000 from SAMPLEAGENT. Charge UGX 500. Balance UGX 900. Trans ID:171234567896."],
    ["Airtel money from a bank", "RECEIVED UGX 5,000 from SAMPLE BANK. Balance UGX 5,100. TID:171234567897."],
  ])("%s → no pattern, no notice (text_llm)", (_label, sms) => {
    expect(smsRegex(sms, ug.patterns, opts())).toBeNull();
    expect(smsNotice(sms, ug.notices)).toBeNull();
  });
});
