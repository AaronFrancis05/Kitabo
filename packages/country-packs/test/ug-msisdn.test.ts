// ug/msisdn.json is dated, sourced data and a valid regex (invariant 14, ADR-0012 §5).
import { describe, expect, it } from "vitest";
import { ugMsisdn } from "../src/index.ts";

const find = (text: string) => text.match(new RegExp(ugMsisdn.pattern, "g")) ?? [];

describe("ug/msisdn.json", () => {
  it("is dated, sourced and says it is unverified (Q34)", () => {
    expect(ugMsisdn.country_code).toBe("256");
    expect(ugMsisdn.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ugMsisdn.source).toContain("Q34");
    expect(ugMsisdn.verified).toBe(false);
  });

  it("matches the ADR-0012 formats", () => {
    for (const n of ["0772 123456", "+256 772 123 456", "256772123456", "0772-123-456", "0752123456", "+256752123456"]) {
      expect(find(`pay ${n} now`)).toEqual([n]);
    }
  });

  it("leaves amounts, dates and long transaction ids alone", () => {
    expect(find("UGX 250,000 on 03/12/2026 14:05, balance 1 256 712")).toEqual([]);
    expect(find("TxnId 07721234567890 and 125677212345678")).toEqual([]);
  });
});
