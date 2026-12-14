import { describe, expect, it } from "vitest";
import {
  add, compare, currencyCode, CurrencyMismatch, divRound, ledgerAmount, money, mulBp, negate, sub, sum,
  type RoundingMode,
} from "../src/money.ts";

const UGX = currencyCode("UGX");
const USD = currencyCode("USD");

describe("currency safety", () => {
  it("add/sub/compare throw CurrencyMismatch on different currencies", () => {
    const a = money(1n, UGX);
    const b = money(1n, USD);
    expect(() => add(a, b)).toThrow(CurrencyMismatch);
    expect(() => sub(a, b)).toThrow(CurrencyMismatch);
    expect(() => compare(a, b)).toThrow(CurrencyMismatch);
    expect(() => sum([a, b], UGX)).toThrow(CurrencyMismatch);
    expect(() => sum([b], UGX)).toThrow(CurrencyMismatch);
  });

  it("sum of an empty list is zero in the named currency", () => {
    expect(sum([], UGX)).toEqual({ minor: 0n, currency: UGX });
  });

  it("adds exactly past 2^53", () => {
    const big = money(9007199254740993n, UGX);
    expect(add(big, money(2n, UGX)).minor).toBe(9007199254740995n);
    expect(sub(big, money(9007199254740993n, UGX)).minor).toBe(0n);
    expect(negate(big).minor).toBe(-9007199254740993n);
    expect(compare(money(1n, UGX), money(2n, UGX))).toBe(-1);
    expect(compare(money(2n, UGX), money(2n, UGX))).toBe(0);
  });

  it("rejects bad codes, non-bigint and non-positive ledger amounts", () => {
    expect(() => currencyCode("ugx")).toThrow(RangeError);
    expect(() => currencyCode("UGXX")).toThrow(RangeError);
    expect(() => money(1 as unknown as bigint, UGX)).toThrow(TypeError);
    expect(() => ledgerAmount(0n, UGX)).toThrow(RangeError);
    expect(() => ledgerAmount(-1n, UGX)).toThrow(RangeError);
    expect(ledgerAmount(1n, UGX).minor).toBe(1n);
  });
});

describe("divRound", () => {
  // [n, d, half_up, floor, ceil]
  const cases: [bigint, bigint, bigint, bigint, bigint][] = [
    [5n, 10n, 1n, 0n, 1n], // exactly .5 rounds away from zero
    [15n, 10n, 2n, 1n, 2n],
    [25n, 10n, 3n, 2n, 3n],
    [-5n, 10n, -1n, -1n, 0n],
    [-15n, 10n, -2n, -2n, -1n],
    [4n, 10n, 0n, 0n, 1n],
    [-4n, 10n, 0n, -1n, 0n],
    [6n, 10n, 1n, 0n, 1n],
    [-6n, 10n, -1n, -1n, 0n],
    [20n, 10n, 2n, 2n, 2n], // exact
    [-20n, 10n, -2n, -2n, -2n],
    [0n, 7n, 0n, 0n, 0n],
    [1n, 3n, 0n, 0n, 1n],
    [2n, 3n, 1n, 0n, 1n],
    [5n, -10n, -1n, -1n, 0n], // negative divisor is normalised
    [18014398509481987n, 2n, 9007199254740994n, 9007199254740993n, 9007199254740994n], // past 2^53
  ];
  it.each(cases)("%s / %s", (n, d, h, f, c) => {
    expect(divRound(n, d, "half_up")).toBe(h);
    expect(divRound(n, d, "floor")).toBe(f);
    expect(divRound(n, d, "ceil")).toBe(c);
  });

  it("throws on zero divisor and unknown mode", () => {
    expect(() => divRound(1n, 0n, "half_up")).toThrow(RangeError);
    expect(() => divRound(1n, 3n, "nearest" as RoundingMode)).toThrow(RangeError);
  });
});

describe("mulBp", () => {
  it("rates in basis points, named rounding", () => {
    expect(mulBp(money(20_000_000n, UGX), 40n, "half_up").minor).toBe(80_000n); // 0.4% of 20M
    expect(mulBp(money(1n, UGX), 40n, "half_up").minor).toBe(0n); // 0.004 rounds to 0
    expect(mulBp(money(125n, UGX), 40n, "half_up").minor).toBe(1n); // 0.5 exactly → 1
    expect(mulBp(money(125n, UGX), 40n, "floor").minor).toBe(0n);
    expect(mulBp(money(124n, UGX), 40n, "half_up").minor).toBe(0n); // 0.496
    expect(mulBp(money(-125n, UGX), 40n, "half_up").minor).toBe(-1n);
    expect(mulBp(money(1n, UGX), 1n, "ceil").minor).toBe(1n);
    expect(mulBp(money(3n, UGX), 10_000n, "floor")).toEqual({ minor: 3n, currency: UGX });
  });
});
