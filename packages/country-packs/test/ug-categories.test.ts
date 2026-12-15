// ug/categories.json, ug/category-rules.json and ug/review-policy.json are dated, sourced data (invariant 14).
// Their Zod, kind and regex-safety checks live in packages/ai (categorise-pack.test.ts).
import { describe, expect, it } from "vitest";
import { ugCategories, ugCategoryRules, ugReviewPolicy } from "../src/index.ts";

type Dated = { effective_from: string; checked: string; source: string };
const files: Array<[string, unknown]> = [["categories", ugCategories], ["category-rules", ugCategoryRules], ["review-policy", ugReviewPolicy]];

describe("ug categoriser pack files", () => {
  for (const [name, data] of files) {
    it(`${name} is dated and sourced`, () => {
      const d = data as Dated;
      expect(d.effective_from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(d.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(d.source.length).toBeGreaterThan(20);
    });
  }
  it("categories say Luganda names are open (Q38)", () => {
    expect((ugCategories as Dated).source).toContain("Q38");
  });
  it("every country rule has its own source", () => {
    for (const r of (ugCategoryRules as { rules: Array<{ source: string }> }).rules) expect(r.source.length).toBeGreaterThan(10);
  });
  it("review thresholds are strings, never JSON numbers (invariant 3)", () => {
    const p = ugReviewPolicy as { new_counterparty_review_above_minor: unknown; sanity_ceiling_minor: unknown; big_and_odd: { floor_minor: unknown } };
    expect(typeof p.new_counterparty_review_above_minor).toBe("string");
    expect(typeof p.sanity_ceiling_minor).toBe("string");
    expect(typeof p.big_and_odd.floor_minor).toBe("string");
  });
});
