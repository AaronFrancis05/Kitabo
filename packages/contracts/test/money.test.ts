import { describe, expect, it } from "vitest";
import { MoneyWire, moneyFromWire, moneyToWire, TransactionSummary } from "../src/index.ts";

describe("MoneyWire (ADR-0008 §4)", () => {
  it("round-trips a value above 2^53 exactly", () => {
    const big = 9007199254740993n;
    const wire = moneyToWire(big, "UGX");
    expect(wire).toEqual({ minor: "9007199254740993", currency: "UGX" });
    expect(moneyFromWire(JSON.parse(JSON.stringify(wire)) as MoneyWire).minor).toBe(big);
  });

  it.each([12.5, 1000, "12.50", "1e3", "007", "", "-", " 1"])("rejects %j as minor", (minor) => {
    expect(MoneyWire.safeParse({ minor, currency: "UGX" }).success).toBe(false);
  });

  it("accepts negatives and zero (balances) and rejects a bad currency", () => {
    expect(MoneyWire.safeParse({ minor: "-500", currency: "UGX" }).success).toBe(true);
    expect(MoneyWire.safeParse({ minor: "0", currency: "UGX" }).success).toBe(true);
    expect(MoneyWire.safeParse({ minor: "1", currency: "ugx" }).success).toBe(false);
  });
});

describe("TransactionSummary", () => {
  it("accepts a PostgREST-shaped row", () => {
    const body = {
      id: "0b9f8a5e-3c1d-4f2a-9b7e-6d5c4b3a2f10",
      business_id: "11111111-1111-4111-8111-111111111111",
      kind: "sale",
      direction: "in",
      amount: { minor: "25000", currency: "UGX" },
      occurred_at: "2026-03-03T06:00:00+00:00",
      business_date: "2026-03-03",
      status: "confirmed",
      confidence_bp: 9500,
    };
    expect(TransactionSummary.parse(body)).toEqual(body);
    expect(TransactionSummary.safeParse({ ...body, amount: { minor: 25000, currency: "UGX" } }).success).toBe(false);
  });
});
