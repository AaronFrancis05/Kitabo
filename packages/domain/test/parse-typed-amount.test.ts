import { describe, expect, it } from "vitest";
import { parseTypedAmount, type ParseTypedAmountFailure } from "../src/parse-amount.ts";

const UGX = 0;

describe("parseTypedAmount: accepted (UGX)", () => {
  const ok: [string, bigint][] = [
    ["300k", 300_000n],
    ["300K", 300_000n],
    ["45,000/=", 45_000n],
    ["45,000 /=", 45_000n],
    ["45,000=/", 45_000n],
    ["UGX 25,000", 25_000n],
    ["ugx25000", 25_000n],
    ["USh 25,000", 25_000n],
    ["Shs 25000", 25_000n],
    ["Shs. 25,000/=", 25_000n],
    ["sh.300,000", 300_000n],
    ["Sh 300k", 300_000n],
    ["1.5m", 1_500_000n],
    ["1.5 million", 1_500_000n],
    ["2 million", 2_000_000n],
    ["2 Million", 2_000_000n],
    ["300 thousand", 300_000n],
    ["300 k", 300_000n],
    ["  UGX 1,000,000  ", 1_000_000n],
    ["25000", 25_000n],
  ];
  it.each(ok)("%j → %s", (text, minor) => {
    expect(parseTypedAmount(text, UGX)).toEqual({ ok: true, minor });
  });
});

describe("parseTypedAmount: rejected (UGX)", () => {
  const bad: [string, ParseTypedAmountFailure][] = [
    ["1.2345k", "fraction_below_minor_unit"],
    ["emitwalo esatu", "no_numerals"], // Luganda words only (Q36)
    ["three hundred thousand", "no_numerals"],
    ["", "empty"],
    ["   ", "empty"],
    ["-300k", "sign"],
    ["UGX -300k", "sign"],
    ["300 shillings", "bad_format"],
    ["about 300k", "bad_format"],
    ["300k for sugar", "bad_format"],
    ["25.000", "ambiguous_separator"],
    ["0k", "zero"],
    ["UGX", "no_numerals"],
    ["300 thousands", "bad_format"],
  ];
  it.each(bad)("%j → %s", (text, reason) => {
    expect(parseTypedAmount(text, UGX)).toEqual({ ok: false, reason });
  });
});

describe("parseTypedAmount: exponent 2", () => {
  it("USD-like cents", () => {
    expect(parseTypedAmount("1.5k", 2)).toEqual({ ok: true, minor: 150_000n });
  });
});
