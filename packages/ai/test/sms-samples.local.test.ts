// The real SMS samples (V75, evals/samples/sms). Samples are git-ignored (rules/ai.md), so this skips
// where the file is absent, as in CI. It reports sample ids, pattern ids and counts only, never the
// samples' text, amounts or TIDs.
import { currencies, ugMsisdn, ugSmsPatterns } from "@kitabo/country-packs";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { smsNotice, smsRegex, validateSmsPatterns } from "../src/extractors/sms-regex.ts";
import { PhoneTokeniser } from "../src/phone-tokens.ts";

const file = fileURLToPath(new URL("../../../evals/samples/sms/sms-samples.txt", import.meta.url));
const present = existsSync(file);

/** Where each sample must go: a transaction pattern, a notice, or nothing (→ text_llm). */
const EXPECTED: Record<string, string | null> = {
  ...Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`A${String(i + 1).padStart(2, "0")}`, "airtel_money_sent"])),
  C01: "airtel_card_load",
  C02: "airtel_card_load",
  C03: "airtel_card_load",
  C06: "airtel_card_load",
  C04: "notice:airtel_card_failed",
  C05: null,
  Q01: "notice:airtel_quickloan_advert",
  Q02: null,
  Q03: null,
  Q04: null,
  M01: "notice:mtn_momoadvance_unpaid",
  M04: "notice:mtn_momoadvance_unpaid",
  M05: "notice:mtn_momoadvance_unpaid",
  M06: "notice:mtn_momoadvance_unpaid",
  M09: "notice:mtn_momoadvance_unpaid",
  M10: "notice:mtn_momoadvance_outstanding",
  M03: "notice:mtn_momoadvance_limit",
  M02: "notice:mtn_momoadvance_advert",
  M07: "notice:mtn_momoadvance_advert",
  M08: "notice:mtn_momoadvance_advert",
  Z01: "notice:zenka_extended",
  Z02: "notice:zenka_due",
  Z03: "notice:zenka_due",
  Z04: "notice:zenka_due",
  Z05: "notice:zenka_due",
  Z06: "notice:zenka_due",
  Z07: null,
  // MTN money in and out (V76)
  T01: "mtn_momo_received",
  T02: "mtn_momo_received",
  T03: "mtn_momo_deposited",
  T04: "mtn_momo_received",
  T05: "mtn_momo_deposited",
  T06: "mtn_momo_received",
  T07: "mtn_momo_card_offload",
  T08: "mtn_momo_deposited",
  T09: "mtn_momo_received",
  T10: "mtn_momo_received",
  T11: "mtn_momo_received",
  T12: "mtn_momo_received",
  T13: "mtn_momoadvance_repaid",
  T14: "mtn_momo_transferred",
  T15: "mtn_momo_deducted",
  T16: "mtn_momoadvance_used",
  // the AirtelMoney sender (V76)
  R01: "airtel_money_cash_deposit",
  R02: "airtel_money_card_unload",
  R03: "airtel_money_card_unload",
  R04: "airtel_money_card_unload",
  R05: "airtel_money_card_unload",
  R06: "airtel_money_received",
  R07: "airtel_money_received",
  R08: "airtel_money_received_short",
  R09: "airtel_money_cash_deposit",
  R10: "airtel_money_cash_deposit",
  R11: "airtel_money_paid",
  R12: "airtel_money_paid",
  R13: "airtel_money_paid",
  R14: "airtel_money_paid",
  R15: "airtel_money_paid",
  R16: "airtel_money_card_load",
  R17: "airtel_money_card_load",
};

/** Review reasons a sample must carry. T14's balance has a fraction of a shilling, which isn't rounded (invariant 3, Q39). */
const EXPECTED_REVIEW: Record<string, string[]> = { T14: ["balance_unparsed"] };

/** Patterns whose SMS print a phone, a counterparty, a fee, or a date, or that are one leg of an own-account move. */
const WITH_PHONE = new Set(["airtel_money_sent", "mtn_momo_transferred", "airtel_money_received", "airtel_money_received_short"]);
const NO_COUNTERPARTY = new Set(["airtel_card_load", "mtn_momo_card_offload", "mtn_momoadvance_repaid", "mtn_momoadvance_used", "airtel_money_card_unload", "airtel_money_card_load"]);
const WITH_FEE = new Set(["airtel_money_sent", "mtn_momo_card_offload", "mtn_momo_received", "mtn_momo_deducted", "mtn_momoadvance_used", "airtel_money_paid", "airtel_money_card_load"]);
const NO_BALANCE = new Set(["mtn_momoadvance_repaid", "mtn_momoadvance_used"]);
const NO_DATE = new Set(["airtel_money_sent", "mtn_momo_deducted", "airtel_money_received", "airtel_money_received_short"]);
const TRANSFER = new Set(["airtel_card_load", "mtn_momo_card_offload", "airtel_money_card_unload", "airtel_money_card_load"]);
/** Arrival date for samples whose screenshot didn't show one ("Received: not supplied"). */
const FALLBACK_RECEIVED = "2026-12-15";

function readSamples(): { id: string; received: string; sms: string }[] {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const out: { id: string; received: string; sms: string }[] = [];
  lines.forEach((line, i) => {
    const h = /^\[([A-Z]\d{2})\] Received: (?:(\d{4}-\d{2}-\d{2})|not supplied)/.exec(line);
    if (h) out.push({ id: h[1] ?? "", received: h[2] ?? FALLBACK_RECEIVED, sms: lines[i + 1] ?? "" });
  });
  return out;
}

describe.skipIf(!present)("real SMS samples (local only)", () => {
  it("routes every sample as expected: pattern, notice or text_llm", () => {
    const pack = validateSmsPatterns(ugSmsPatterns);
    const samples = readSamples();
    expect(samples.map((s) => s.id).sort()).toEqual(Object.keys(EXPECTED).sort());

    const problems: string[] = [];
    for (const s of samples) {
      const opts = { currencies, businessDate: s.received, tokeniser: new PhoneTokeniser(ugMsisdn) };
      const tx = smsRegex(s.sms, pack.patterns, opts);
      const notice = smsNotice(s.sms, pack.notices);
      if (tx && notice) problems.push(`${s.id}: matches both ${tx.patternId} and notice ${notice.patternId}`);
      // First match wins in smsRegex, so overlapping patterns would hide each other: each sample matches at most one.
      const all = pack.patterns.filter((p) => p.re.test(s.sms.trim())).map((p) => p.id);
      if (all.length > 1) problems.push(`${s.id}: matches ${all.length} patterns (${all.join(", ")})`);
      const got = tx ? tx.patternId : notice ? `notice:${notice.patternId}` : null;
      if (got !== EXPECTED[s.id]) problems.push(`${s.id}: expected ${EXPECTED[s.id] ?? "no match"}, got ${got ?? "no match"}`);

      const c = tx?.candidates[0];
      if (c) {
        const id = tx.patternId;
        const missing: string[] = (["amount_minor", "currency", "external_ref"] as const).filter((k) => c[k] === null);
        const review = EXPECTED_REVIEW[s.id] ?? [];
        if (!NO_BALANCE.has(id) && c.balance_after_minor === null && !review.includes("balance_unparsed")) missing.push("balance_after_minor");
        if (WITH_FEE.has(id) && c.fee_minor === null) missing.push("fee_minor");
        if (WITH_PHONE.has(id) && !/^«P\d+»$/.test(c.counterparty.phone_token ?? "")) missing.push("phone_token");
        if (!NO_COUNTERPARTY.has(id) && c.counterparty.name === null) missing.push("counterparty");
        if (c.date_source !== (NO_DATE.has(id) ? "arrival" : "sms")) problems.push(`${s.id}: date_source ${c.date_source}`);
        if (c.kind_hint !== (TRANSFER.has(id) ? "transfer" : null)) problems.push(`${s.id}: kind_hint ${c.kind_hint}`);
        if (missing.length > 0) problems.push(`${s.id}: null ${missing.join(", ")}`);
        if (c.review_reasons.join(",") !== review.join(",")) problems.push(`${s.id}: review [${c.review_reasons.join(", ")}]`);
        if (!/^\d+$/.test(c.external_ref ?? "")) problems.push(`${s.id}: external_ref not digits`);
      }
    }
    expect(problems).toEqual([]);
    const routed = samples.length - problems.length;
    console.log(`sms samples: ${routed}/${samples.length} routed as expected`);
  });
});
