import { describe, expect, it } from "vitest";
import {
  cashFlowEffect, checkTransferPair, isAllowed, isReversed, KINDS, plEffect, turnoverEffect,
  type Direction, type Kind, type LedgerRow,
} from "../src/ledger.ts";
import { currencyCode, ledgerAmount, sum } from "../src/money.ts";

const UGX = currencyCode("UGX");
const row = (kind: Kind, direction: Direction, minor: bigint, accountId = "mtn"): LedgerRow => ({
  kind, direction, amount: ledgerAmount(minor, UGX), accountId,
});

// domain.md §4, written out per kind × direction: [allowed, reversed, pl sign, turnover sign, cash-flow section]
type Expect = [boolean, boolean?, (-1 | 0 | 1)?, (-1 | 0 | 1)?, ("operating" | "financing" | "none")?];
const TABLE: Record<Kind, Record<Direction, Expect>> = {
  sale: { in: [true, false, 1, 1, "operating"], out: [true, true, -1, -1, "operating"] },
  other_income: { in: [true, false, 1, 0, "operating"], out: [false] },
  stock_purchase: { out: [true, false, -1, 0, "operating"], in: [true, true, 1, 0, "operating"] },
  expense: { out: [true, false, -1, 0, "operating"], in: [true, true, 1, 0, "operating"] },
  fee: { out: [true, false, -1, 0, "operating"], in: [true, true, 1, 0, "operating"] },
  transfer: { out: [true, false, 0, 0, "none"], in: [true, false, 0, 0, "none"] },
  drawing: { out: [true, false, 0, 0, "financing"], in: [false] },
  capital_in: { in: [true, false, 0, 0, "financing"], out: [false] },
  loan_in: { in: [true, false, 0, 0, "financing"], out: [false] },
  loan_repayment: { out: [true, false, 0, 0, "financing"], in: [false] },
};

describe("every kind × direction matches domain.md §4", () => {
  const cases = KINDS.flatMap((k) => (["in", "out"] as const).map((dir) => [k, dir] as const));
  it("covers all 10 kinds", () => expect(Object.keys(TABLE).sort()).toEqual([...KINDS].sort()));

  it.each(cases)("%s %s", (kind, dir) => {
    const [allowed, reversed, pl, turnover, section] = TABLE[kind][dir];
    expect(isAllowed(kind, dir)).toBe(allowed);
    const r = row(kind, dir, 1000n);
    if (!allowed) {
      expect(() => isReversed(kind, dir)).toThrow(RangeError);
      expect(() => plEffect(r)).toThrow(RangeError);
      expect(() => turnoverEffect(r)).toThrow(RangeError);
      expect(() => cashFlowEffect(r)).toThrow(RangeError);
      return;
    }
    expect(isReversed(kind, dir)).toBe(reversed);
    expect(plEffect(r).minor).toBe(BigInt(pl!) * 1000n);
    expect(turnoverEffect(r).minor).toBe(BigInt(turnover!) * 1000n);
    const cf = cashFlowEffect(r);
    expect(cf.section).toBe(section);
    expect(cf.amount.minor).toBe(section === "none" ? 0n : (dir === "in" ? 1000n : -1000n));
  });

  it("rejects a non-positive amount on a row", () => {
    const bad = { kind: "sale", direction: "in", amount: { minor: 0n, currency: UGX }, accountId: "mtn" } as const;
    expect(() => plEffect(bad)).toThrow(RangeError);
  });
});

// domain.md §4 worked examples: [name, rows, P&L, turnover, operating cash, financing cash]
const EXAMPLES: [string, LedgerRow[], bigint, bigint, bigint, bigint][] = [
  ["customer pays 25,000 by MoMo", [row("sale", "in", 25_000n)], 25_000n, 25_000n, 25_000n, 0n],
  [
    "withdraws 200,000 at an agent, fee 3,500 (P&L is only the fee)",
    [row("transfer", "out", 200_000n, "mtn"), row("transfer", "in", 200_000n, "cash"), row("fee", "out", 3_500n)],
    -3_500n, 0n, -3_500n, 0n,
  ],
  ["sends 150,000 to a supplier", [row("stock_purchase", "out", 150_000n)], -150_000n, 0n, -150_000n, 0n],
  ["buys 10,000 airtime", [row("expense", "out", 10_000n)], -10_000n, 0n, -10_000n, 0n],
  ["pays school fees 400,000 (drawing)", [row("drawing", "out", 400_000n)], 0n, 0n, 0n, -400_000n],
  ["SACCO loan disbursed 2,000,000", [row("loan_in", "in", 2_000_000n)], 0n, 0n, 0n, 2_000_000n],
  [
    "instalment 220,000 = 200,000 principal + 20,000 interest",
    [row("loan_repayment", "out", 200_000n), row("expense", "out", 20_000n)],
    -20_000n, 0n, -20_000n, -200_000n,
  ],
  [
    "50,000 MTN → own Airtel",
    [row("transfer", "out", 50_000n, "mtn"), row("transfer", "in", 50_000n, "airtel")],
    0n, 0n, 0n, 0n,
  ],
  ["unknown incoming 80,000 (default guess: sale)", [row("sale", "in", 80_000n)], 80_000n, 80_000n, 80_000n, 0n],
];

describe("domain.md §4 worked examples", () => {
  it("has all 9", () => expect(EXAMPLES).toHaveLength(9));

  it.each(EXAMPLES)("%s", (_name, rows, pl, turnover, operating, financing) => {
    const transfers = rows.filter((r) => r.kind === "transfer");
    if (transfers.length > 0) {
      expect(transfers).toHaveLength(2);
      expect(checkTransferPair(transfers[0]!, transfers[1]!)).toEqual({ ok: true });
    }
    expect(sum(rows.map(plEffect), UGX).minor).toBe(pl);
    expect(sum(rows.map(turnoverEffect), UGX).minor).toBe(turnover);
    const cf = rows.map(cashFlowEffect);
    expect(sum(cf.filter((c) => c.section === "operating").map((c) => c.amount), UGX).minor).toBe(operating);
    expect(sum(cf.filter((c) => c.section === "financing").map((c) => c.amount), UGX).minor).toBe(financing);
    expect(sum(cf.filter((c) => c.section === "none").map((c) => c.amount), UGX).minor).toBe(0n);
  });

  it("a refund to a customer cuts turnover (net of refunds)", () => {
    const rows = [row("sale", "in", 25_000n), row("sale", "out", 5_000n)];
    expect(sum(rows.map(turnoverEffect), UGX).minor).toBe(20_000n);
  });
});

describe("checkTransferPair (domain.md §16.2)", () => {
  const out = row("transfer", "out", 50_000n, "mtn");
  const inn = row("transfer", "in", 50_000n, "airtel");
  it("accepts out+in in either order", () => {
    expect(checkTransferPair(out, inn)).toEqual({ ok: true });
    expect(checkTransferPair(inn, out)).toEqual({ ok: true });
  });
  it("rejects same account, unequal amount, two out legs, other kinds and mixed currencies", () => {
    expect(checkTransferPair(out, row("transfer", "in", 50_000n, "mtn"))).toEqual({ ok: false, reason: "same_account" });
    expect(checkTransferPair(out, row("transfer", "in", 49_999n, "airtel"))).toEqual({ ok: false, reason: "amount_mismatch" });
    expect(checkTransferPair(out, row("transfer", "out", 50_000n, "airtel"))).toEqual({ ok: false, reason: "not_out_and_in" });
    expect(checkTransferPair(out, row("sale", "in", 50_000n, "airtel"))).toEqual({ ok: false, reason: "not_transfer" });
    const usd = { ...inn, amount: ledgerAmount(50_000n, currencyCode("USD")) };
    expect(checkTransferPair(out, usd)).toEqual({ ok: false, reason: "currency_mismatch" });
  });
});
