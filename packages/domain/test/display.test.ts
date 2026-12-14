import { describe, expect, it } from "vitest";
import { formatMoney } from "../src/display.ts";
import { currencyCode, money } from "../src/money.ts";

const UGX = currencyCode("UGX");

describe("formatMoney", () => {
  it("formats UGX with no decimals", () => {
    const s = formatMoney(money(25_000n, UGX), "en-UG", 0);
    expect(s).toContain("25,000");
    expect(s).not.toMatch(/\./);
  });

  it("formats past 2^53 exactly", () => {
    expect(formatMoney(money(9007199254740993n, UGX), "en-UG", 0)).toContain("9,007,199,254,740,993");
  });

  it("handles negatives, zero and currencies with minor units", () => {
    expect(formatMoney(money(-3_500n, UGX), "en-UG", 0)).toMatch(/-.*3,500/);
    expect(formatMoney(money(0n, UGX), "en-UG", 0)).toMatch(/\b0\b/);
    expect(formatMoney(money(1_250n, currencyCode("USD")), "en-US", 2)).toBe("$12.50");
    expect(formatMoney(money(5n, currencyCode("USD")), "en-US", 2)).toBe("$0.05");
    expect(formatMoney(money(-5n, currencyCode("USD")), "en-US", 2)).toBe("-$0.05");
    expect(() => formatMoney(money(1n, UGX), "en-UG", -1)).toThrow(RangeError);
  });
});
