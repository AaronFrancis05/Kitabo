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
};

function readSamples(): { id: string; received: string; sms: string }[] {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const out: { id: string; received: string; sms: string }[] = [];
  lines.forEach((line, i) => {
    const h = /^\[([A-Z]\d{2})\] Received: (\d{4}-\d{2}-\d{2})/.exec(line);
    if (h) out.push({ id: h[1] ?? "", received: h[2] ?? "", sms: lines[i + 1] ?? "" });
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
      const got = tx ? tx.patternId : notice ? `notice:${notice.patternId}` : null;
      if (got !== EXPECTED[s.id]) problems.push(`${s.id}: expected ${EXPECTED[s.id] ?? "no match"}, got ${got ?? "no match"}`);

      const c = tx?.candidates[0];
      if (c) {
        const missing = (["amount_minor", "currency", "external_ref", "balance_after_minor"] as const).filter((k) => c[k] === null);
        if (tx.patternId === "airtel_money_sent") {
          if (c.fee_minor === null) missing.push("fee_minor" as never);
          if (c.counterparty.phone_token === null) missing.push("phone_token" as never);
          if (c.direction !== "out" || c.date_source !== "arrival") problems.push(`${s.id}: direction or date_source`);
        }
        if (tx.patternId === "airtel_card_load" && (c.kind_hint !== "transfer" || c.direction !== "in" || c.date_source !== "sms")) {
          problems.push(`${s.id}: kind_hint, direction or date_source`);
        }
        if (missing.length > 0) problems.push(`${s.id}: null ${missing.join(", ")}`);
        if (c.needs_review) problems.push(`${s.id}: needs_review (${c.review_reasons.join(", ")})`);
        if (!/^\d+$/.test(c.external_ref ?? "")) problems.push(`${s.id}: external_ref not digits`);
      }
    }
    expect(problems).toEqual([]);
    const routed = samples.length - problems.length;
    console.log(`sms samples: ${routed}/${samples.length} routed as expected`);
  });
});
