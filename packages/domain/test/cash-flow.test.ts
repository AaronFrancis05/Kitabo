import { describe, expect, it } from "vitest";
import { netFlow, periodCashFlow, type PeriodCashFlow, type WalletInput, type WalletSum } from "../src/cash-flow.ts";
import { parseBusinessDate, type DateRange } from "../src/dates.ts";
import { isAllowed, KINDS, type Direction, type Kind } from "../src/ledger.ts";
import { currencyCode, ledgerAmount, money } from "../src/money.ts";
import { periodTotals } from "../src/period.ts";

const UGX = currencyCode("UGX");
const NOV: DateRange = { start: parseBusinessDate("2026-11-01"), end: parseBusinessDate("2026-11-30") };
const ugx = (n: bigint) => money(n, UGX);
const row = (accountId: string, kind: Kind, direction: Direction, minor: bigint, waiting = false): WalletSum =>
  ({ accountId, kind, direction, amount: ledgerAmount(minor, UGX), waiting });
const wallet = (id: string, start: { date: string; balance: bigint; before?: bigint; inside: bigint } | null = null, agrees = true): WalletInput => ({
  id, agrees,
  start: start && { date: parseBusinessDate(start.date), balance: ugx(start.balance), before: ugx(start.before ?? 0n), inside: ugx(start.inside) },
});
type Flow = PeriodCashFlow["total"];
/** [opening, operating, financing, transfers, waiting in, waiting out, closing] */
const line = (f: Flow) => [f.opening, f.operating, f.financing, f.transfers, f.waitingIn, f.waitingOut, f.closing].map((m) => m?.minor ?? null);

describe("periodCashFlow (domain.md §3, §10)", () => {
  // domain.md §4 worked examples, on MTN with 1,000,000 on the 1st: [operating, financing, transfers] per wallet
  it.each<[string, WalletSum[], bigint[], bigint[]]>([
    ["a customer pays 25,000", [row("mtn", "sale", "in", 25_000n)], [25_000n, 0n, 0n], [0n, 0n, 0n]],
    ["a withdrawal with its fee", [row("mtn", "transfer", "out", 200_000n), row("cash", "transfer", "in", 200_000n), row("mtn", "fee", "out", 3_500n)], [-3_500n, 0n, -200_000n], [0n, 0n, 200_000n]],
    ["stock for 150,000", [row("mtn", "stock_purchase", "out", 150_000n)], [-150_000n, 0n, 0n], [0n, 0n, 0n]],
    ["school fees from the shop's wallet", [row("mtn", "drawing", "out", 400_000n)], [0n, -400_000n, 0n], [0n, 0n, 0n]],
    ["a loan", [row("mtn", "loan_in", "in", 2_000_000n)], [0n, 2_000_000n, 0n], [0n, 0n, 0n]],
    ["an instalment and its interest", [row("mtn", "loan_repayment", "out", 200_000n), row("mtn", "expense", "out", 20_000n)], [-20_000n, -200_000n, 0n], [0n, 0n, 0n]],
    ["a refund to a customer", [row("mtn", "sale", "out", 9_000n)], [-9_000n, 0n, 0n], [0n, 0n, 0n]],
  ])("%s", (_name, rows, mtn, cash) => {
    const inside = mtn.reduce((a, b) => a + b, 0n);
    const cf = periodCashFlow([wallet("mtn", { date: "2026-10-01", balance: 900_000n, before: 100_000n, inside }), wallet("cash")], rows, NOV, UGX);
    expect(line(cf.wallets[0]!)).toEqual([1_000_000n, ...mtn, 0n, 0n, 1_000_000n + inside]);
    expect(line(cf.wallets[1]!)).toEqual([null, ...cash, 0n, 0n, null]);
  });

  it("waiting rows change the balance and stay out of the operating line", () => {
    const rows = [row("mtn", "sale", "in", 500n), row("mtn", "sale", "in", 80n, true), row("mtn", "transfer", "out", 30n, true)];
    const cf = periodCashFlow([wallet("mtn", { date: "2026-11-01", balance: 1_000n, inside: 550n })], rows, NOV, UGX);
    expect(line(cf.wallets[0]!)).toEqual([1_000n, 500n, 0n, 0n, 80n, 30n, 1_550n]);
  });

  it("unknown balances stay null, with the reason", () => {
    const rows = [row("a", "sale", "in", 10n), row("b", "sale", "in", 20n), row("c", "sale", "in", 30n), row("d", "sale", "in", 40n)];
    const cf = periodCashFlow([
      wallet("a"), // never had a reconciled statement
      wallet("b", { date: "2026-10-01", balance: 5n, inside: 20n }, false), // a statement is missing
      wallet("c", { date: "2026-11-23", balance: 7n, inside: 25n }), // starts inside the month: 5 of the 30 came before
      wallet("d", { date: "2026-12-01", balance: 9n, inside: 0n }), // starts after it
    ], rows, NOV, UGX);
    expect(cf.wallets.map((w) => [w.why, w.opening?.minor ?? null, w.closing?.minor ?? null])).toEqual([
      ["no_start", null, null], ["disagrees", null, null], ["starts_later", null, 32n], ["no_start", null, null],
    ]);
    expect(cf.wallets.map((w) => w.operating.minor)).toEqual([10n, 20n, 30n, 40n]); // what moved is still shown
    expect([cf.total.opening, cf.total.closing]).toEqual([null, null]);
  });

  it("the total has a balance only when every wallet has one", () => {
    const a = wallet("a", { date: "2026-11-01", balance: 100n, inside: 0n });
    const b = wallet("b", { date: "2026-11-01", balance: -30n, inside: 0n });
    const late = wallet("b", { date: "2026-11-02", balance: 50n, inside: 0n });
    expect(line(periodCashFlow([a, b], [], NOV, UGX).total)).toEqual([70n, 0n, 0n, 0n, 0n, 0n, 70n]);
    expect(line(periodCashFlow([a, late], [], NOV, UGX).total)).toEqual([null, 0n, 0n, 0n, 0n, 0n, 150n]);
    expect(line(periodCashFlow([a, wallet("cash")], [], NOV, UGX).total)).toEqual([null, 0n, 0n, 0n, 0n, 0n, null]);
    expect(line(periodCashFlow([], [], NOV, UGX).total)).toEqual([null, 0n, 0n, 0n, 0n, 0n, null]);
  });

  it("refuses rows of an unknown wallet, a wallet listed twice, and balances that the flows don't explain", () => {
    expect(() => periodCashFlow([wallet("a")], [row("b", "sale", "in", 1n)], NOV, UGX)).toThrow(/unknown wallet/);
    expect(() => periodCashFlow([wallet("a"), wallet("a")], [], NOV, UGX)).toThrow(/twice/);
    expect(() => periodCashFlow([wallet("a", { date: "2026-11-01", balance: 0n, inside: 2n })], [row("a", "sale", "in", 1n)], NOV, UGX)).toThrow(/disagree/);
    expect(() => periodCashFlow([wallet("a")], [row("a", "drawing", "in", 1n)], NOV, UGX)).toThrow(/not allowed/);
  });

  it("property: the lines explain the balance, transfers add up to 0, and operating is the profit, wallet by wallet", () => {
    let seed = 20_261_225; // a small seeded generator, so a failure repeats
    const next = (n: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * n); }; // the high bits: the low ones repeat
    const ids = ["mtn", "airtel", "cash"];
    const seen = new Set<string>();
    for (let round = 0; round < 300; round++) {
      const rows: WalletSum[] = [];
      for (let i = next(25); i > 0; i--) {
        const [kind, direction] = [KINDS[next(KINDS.length)]!, next(2) === 0 ? "in" as const : "out" as const];
        const [minor, waiting] = [BigInt(next(1_000_000) + 1) * 10_000_000_000n, next(4) === 0];
        const at = next(3);
        if (kind === "transfer") { // always a pair (invariant 6)
          rows.push(row(ids[at]!, kind, "out", minor, waiting), row(ids[(at + 1) % 3]!, kind, "in", minor, waiting));
        } else if (isAllowed(kind, direction)) {
          rows.push(row(ids[at]!, kind, direction, minor, waiting));
        }
      }
      for (const r of rows) seen.add(`${r.kind} ${r.waiting}`);
      const balance = BigInt(next(5_000_000)) - 1_000_000n;
      const signed = (id: string) => rows.filter((r) => r.accountId === id).reduce((a, r) => a + (r.direction === "in" ? r.amount.minor : -r.amount.minor), 0n);
      const cf = periodCashFlow(ids.map((id) => wallet(id, { date: "2026-11-01", balance, inside: signed(id) })), rows, NOV, UGX);
      for (const w of [...cf.wallets, cf.total]) {
        const [o, op, fin, tr, wi, wo, c] = line(w) as bigint[];
        expect(o! + op! + fin! + tr! + wi! - wo!).toBe(c);
        expect(netFlow(w).minor).toBe(c! - o!);
      }
      expect(cf.wallets.reduce((a, w) => a + w.transfers.minor, 0n)).toBe(0n);
      expect(cf.total.transfers.minor).toBe(0n);
      const profit = (of: readonly WalletSum[]) => periodTotals(of.filter((r) => !r.waiting).map((r) => ({ ...r, category: "x" })), UGX).profit.minor;
      expect(cf.total.operating.minor).toBe(profit(rows));
      // Per wallet too: a pair of transfers cancels out in the total, so only here would one counted as sales show.
      for (const w of cf.wallets) expect(w.operating.minor).toBe(profit(rows.filter((r) => r.accountId === w.id)));
    }
    expect(seen.size).toBe(KINDS.length * 2); // every kind came up, confirmed and waiting
  });
});
