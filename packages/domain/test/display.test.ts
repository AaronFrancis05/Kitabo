import { describe, expect, it } from "vitest";
import { formatFigure, formatMoney } from "../src/display.ts";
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

describe("formatMoney for the screens", () => {
  const show = (minor: bigint, plus = false) => formatMoney(money(minor, UGX), "en-UG", 0, { code: true, plus }).replaceAll("\u00a0", " ");

  it("shows UGX, and a sign where one is asked for", () => {
    expect([show(652_000n), show(30_000n, true), show(-45_000n, true), show(-45_000n), show(0n, true)]).toEqual([
      "UGX 652,000", "+UGX 30,000", "-UGX 45,000", "-UGX 45,000", "UGX 0",
    ]);
  });

  it("gives the figure alone, exactly", () => {
    expect(formatFigure(money(-9007199254740993n, UGX), "en-UG", 0)).toBe("9,007,199,254,740,993");
    expect(formatFigure(money(1_250n, currencyCode("USD")), "en-US", 2)).toBe("12.50");
  });
});
