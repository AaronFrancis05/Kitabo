// ug/sms-patterns.json is dated, sourced data (invariant 14), written only from real samples (V75).
// The Zod, anchoring and regex-compile checks live in packages/ai (sms-regex.test.ts).
import { describe, expect, it } from "vitest";
import { ugSmsPatterns, type SmsPatternSet } from "../src/index.ts";

describe("ug/sms-patterns.json", () => {
  const set = ugSmsPatterns as SmsPatternSet;
  it("is dated and sourced, and names V75 and the open Q35", () => {
    expect(set.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(set.source).toContain("V75");
    expect(set.source).toContain("Q35");
  });
  it("every pattern and notice is dated, sourced from V75 or V76 and verified", () => {
    for (const p of [...set.patterns, ...set.notices]) {
      expect(p.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(p.source).toMatch(/V7[56]/);
      expect(p.verified).toBe(true);
    }
  });
  it("trusts the clock only where samples showed it matches the phone (V76); AirtelCard does not (Q37)", () => {
    const trusted = set.patterns.filter((p) => p.clock_trusted).map((p) => p.provider);
    expect(new Set(trusted)).toEqual(new Set(["mtn_momo", "airtel_money"]));
    expect(set.patterns.find((p) => p.id === "airtel_card_load")?.clock_trusted).toBe(false);
  });
  it("ships no patterns for formats with no sample (Q35: agent cash-out, MTN sent to a person, Airtel from a bank)", () => {
    expect(set.source).toContain("agent cash-out");
    expect(set.patterns.some((p) => /withdraw|cash_out|sent_person|from_bank/.test(p.id))).toBe(false);
  });
});
