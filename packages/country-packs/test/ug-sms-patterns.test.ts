// ug/sms-patterns.json is dated, sourced data (invariant 14). It is empty until real samples arrive (Q35);
// the Zod and regex-compile checks live in packages/ai (sms-regex.test.ts).
import { describe, expect, it } from "vitest";
import { ugSmsPatterns, type SmsPatternSet } from "../src/index.ts";

describe("ug/sms-patterns.json", () => {
  const set = ugSmsPatterns as SmsPatternSet;
  it("is dated and sourced, and names Q35", () => {
    expect(set.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(set.source).toContain("Q35");
  });
  it("ships no guessed patterns", () => {
    expect(set.patterns).toEqual([]);
  });
});
