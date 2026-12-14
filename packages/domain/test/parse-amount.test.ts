import { describe, expect, it } from "vitest";
import { parseAmountText, type ParseAmountFailure } from "../src/parse-amount.ts";

const UGX = 0;

describe("parseAmountText: accepted (UGX)", () => {
  const ok: [string, bigint][] = [
    ["25,000", 25_000n], // ADR-0008
    ["25 000", 25_000n], // ADR-0008
    ["300k", 300_000n], // ADR-0008
    ["1.5m", 1_500_000n], // ADR-0008
    ["25000", 25_000n],
    ["  25000 ", 25_000n],
    ["1,000,000", 1_000_000n],
    ["1 000 000", 1_000_000n],
    ["300K", 300_000n],
    ["2M", 2_000_000n],
    ["1,500k", 1_500_000n],
    ["0.5k", 500n],
    ["1.25m", 1_250_000n],
    ["1.2345m", 1_234_500n],
    ["25,000.00", 25_000n], // comma grouping makes the dot a decimal point
    ["25.00", 25n],
    ["9007199254740993", 9007199254740993n], // exact past 2^53
    ["9,007,199,254,740,993", 9007199254740993n],
    ["123456789012345678901234567890", 123456789012345678901234567890n], // 30 chars, exact
  ];
  it.each(ok)("%j → %s", (text, minor) => {
    expect(parseAmountText(text, UGX)).toEqual({ ok: true, minor });
  });
});

describe("parseAmountText: rejected, so the item goes to review", () => {
  const bad: [string, ParseAmountFailure][] = [
    ["1.2345k", "fraction_below_minor_unit"], // ADR-0008: 1234.5 UGX
    ["0.5", "fraction_below_minor_unit"], // ADR-0008
    ["25.5", "fraction_below_minor_unit"],
    ["25,00", "bad_format"],
    ["1,5m", "bad_format"],
    ["25.000", "ambiguous_separator"],
    ["2,50,000", "bad_format"],
    ["25,000 000", "bad_format"], // mixed separators
    ["25  000", "bad_format"],
    [",000", "bad_format"],
    ["25,", "bad_format"],
    ["1.5.0", "bad_format"],
    ["k", "bad_format"],
    ["300kk", "bad_format"],
    ["300 k", "bad_format"],
    ["25e3", "bad_format"],
    ["0x10", "bad_format"],
    ["UGX 25,000", "bad_format"],
    ["-25000", "sign"],
    ["+25000", "sign"],
    ["0", "zero"],
    ["0,000", "zero"],
    ["0.0k", "zero"],
    ["", "empty"],
    ["   ", "empty"],
    ["1234567890123456789012345678901", "too_long"],
  ];
  it.each(bad)("%j → %s", (text, reason) => {
    expect(parseAmountText(text, UGX)).toEqual({ ok: false, reason });
  });
});

describe("parseAmountText: currencies with minor units", () => {
  it("uses the exponent", () => {
    expect(parseAmountText("12.50", 2)).toEqual({ ok: true, minor: 1250n });
    expect(parseAmountText("12", 2)).toEqual({ ok: true, minor: 1200n });
    expect(parseAmountText("12.505", 2)).toEqual({ ok: false, reason: "ambiguous_separator" });
    expect(parseAmountText("12.5055", 2)).toEqual({ ok: false, reason: "fraction_below_minor_unit" });
    expect(parseAmountText("1.5k", 2)).toEqual({ ok: true, minor: 150_000n });
  });

  it("rejects a bad exponent", () => {
    expect(() => parseAmountText("1", -1)).toThrow(RangeError);
    expect(() => parseAmountText("1", 0.5)).toThrow(RangeError);
  });
});
