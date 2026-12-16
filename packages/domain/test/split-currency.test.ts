import { describe, expect, it } from "vitest";
import { parseTypedAmount, splitCurrency, type CurrencyUnit } from "../src/parse-amount.ts";

const TABLE: CurrencyUnit[] = [
  { code: "UGX", exponent: 0 },
  { code: "USD", exponent: 2 },
];

describe("splitCurrency", () => {
  const known: [string, string, string, boolean][] = [
    ["UGX 25,000", "UGX", "25,000", true],
    ["USD 23.60", "USD", "23.60", true],
    ["usd23.60", "USD", "23.60", true],
    ["sh.300,000", "UGX", "300,000", true],
    ["Shs 25000", "UGX", "25000", true],
    ["USh 1.5m", "UGX", "1.5m", true],
    ["45,000/=", "UGX", "45,000", true],
    ["23.60 USD", "USD", "23.60", true],
    ["300k", "UGX", "300k", false],
    ["2 million", "UGX", "2 million", false],
    ["emitwalo esatu", "UGX", "emitwalo esatu", false],
  ];
  it.each(known)("%j → %s %j", (text, currency, rest, marked) => {
    const r = splitCurrency(text, TABLE, "UGX");
    expect(r).toMatchObject({ ok: true, currency, rest, marked });
  });

  const unknown: [string, string | null][] = [
    ["KES 500", "KES"],
    ["kes500", "KES"],
    ["$5", null],
    ["5€", null],
  ];
  it.each(unknown)("%j → unknown_currency (%s)", (text, code) => {
    expect(splitCurrency(text, TABLE, "UGX")).toEqual({ ok: false, reason: "unknown_currency", code });
  });

  it("a trailing word that isn't a known code stays in rest (it then fails to parse)", () => {
    expect(splitCurrency("500 bob", TABLE, "UGX")).toMatchObject({ ok: true, currency: "UGX", rest: "500 bob", marked: false });
  });

  it("the exponent comes from the table, so USD cents are exact", () => {
    const r = splitCurrency("USD 23.60", TABLE, "UGX");
    if (!r.ok) throw new Error("expected ok");
    expect(parseTypedAmount(r.rest, r.exponent)).toEqual({ ok: true, minor: 2360n });
    expect(parseTypedAmount("23.6051", 2)).toMatchObject({ ok: false, reason: "fraction_below_minor_unit" });
  });

  it("throws when the business currency isn't in the table (a programming error)", () => {
    expect(() => splitCurrency("500", TABLE, "EUR")).toThrow(RangeError);
  });
});
