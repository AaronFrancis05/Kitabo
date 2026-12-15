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
  it("every pattern and notice is dated, sourced from V75 and verified", () => {
    for (const p of [...set.patterns, ...set.notices]) {
      expect(p.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(p.source).toContain("V75");
      expect(p.verified).toBe(true);
    }
  });
  it("ships no patterns for formats with no sample (Q35: MTN, Airtel money-in)", () => {
    expect(set.patterns.map((p) => p.id)).toEqual(["airtel_money_sent", "airtel_card_load"]);
    expect(set.patterns.some((p) => p.provider.startsWith("mtn"))).toBe(false);
  });
});
