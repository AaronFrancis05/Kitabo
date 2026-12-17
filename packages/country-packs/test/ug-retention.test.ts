// ug/retention.json is dated, sourced data (invariant 14, B20 D3): never a literal in code.
import { describe, expect, it } from "vitest";
import { ugRetention } from "../src/index.ts";

describe("ug/retention.json", () => {
  it("is dated and sourced, and names the open question it answers for now (Q16)", () => {
    expect(ugRetention.effective_from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ugRetention.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ugRetention.source).toContain("Q16");
  });

  it("keeps raw uploads a whole, positive number of days (30, the user's choice in s52)", () => {
    expect(Number.isSafeInteger(ugRetention.raw_upload_days)).toBe(true);
    expect(ugRetention.raw_upload_days).toBeGreaterThan(0);
    expect(ugRetention.raw_upload_days).toBe(30);
  });
});
