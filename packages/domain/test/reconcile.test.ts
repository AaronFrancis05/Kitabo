// domain.md §8 checks 1–3, plus the statement's own printed totals (B11) (invariant 7): every line reconciles, or the statement fails whole.
import { describe, expect, it } from "vitest";
import { lineDeltaMinor, reconcileStatement, type ReconcileLine } from "../src/reconcile.ts";

const L = (direction: "in" | "out", amount: bigint | null, after: bigint | null, fee: bigint | null = 0n): ReconcileLine => ({
  direction, amountMinor: amount, feeMinor: fee, balanceAfterMinor: after,
});

// Opening 100,000: +50,000 → 150,000; −30,000 → 120,000; +5,000 → 125,000.
const CLEAN = [L("in", 50_000n, 150_000n), L("out", 30_000n, 120_000n), L("in", 5_000n, 125_000n)];

describe("reconcileStatement", () => {
  it("passes a clean statement", () => {
    expect(reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines: CLEAN })).toEqual({
      ok: true, failures: [], firstBrokenLine: null, continuityGap: false,
    });
  });

  it("finds the first broken line mid-statement, and the total fails too", () => {
    const lines = [CLEAN[0]!, L("out", 3_000n, 120_000n), CLEAN[2]!]; // 30,000 misread as 3,000
    const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines });
    expect(r.ok).toBe(false);
    expect(r.firstBrokenLine).toBe(1);
    expect(r.failures).toContainEqual({ check: "running", line: 1, expectedMinor: 147_000n, printedMinor: 120_000n });
    // Later lines are judged from the printed balance, so line 2 still passes on its own.
    expect(r.failures.filter((f) => f.check === "running")).toHaveLength(1);
    expect(r.failures).toContainEqual({ check: "total", expectedMinor: 152_000n, printedMinor: 125_000n });
  });

  it("fails a total mismatch even when every line runs", () => {
    const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 999_999n, lines: CLEAN });
    expect(r.ok).toBe(false);
    expect(r.firstBrokenLine).toBeNull();
    expect(r.failures).toEqual([{ check: "total", expectedMinor: 125_000n, printedMinor: 999_999n }]);
  });

  it("subtracts a fee printed on the same line, for in and out", () => {
    expect(lineDeltaMinor(L("out", 30_000n, 0n, 500n))).toBe(-30_500n);
    expect(lineDeltaMinor(L("in", 30_000n, 0n, 500n))).toBe(29_500n);
    const lines = [L("out", 30_000n, 69_500n, 500n), L("in", 10_000n, 79_500n)];
    expect(reconcileStatement({ openingMinor: 100_000n, closingMinor: 79_500n, lines }).ok).toBe(true);
  });

  it("an unparsed amount, fee or balance breaks the line", () => {
    for (const bad of [L("in", null, 150_000n), L("in", 50_000n, 150_000n, null), L("in", 50_000n, null)]) {
      const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines: [bad, CLEAN[1]!, CLEAN[2]!] });
      expect(r.ok).toBe(false);
      expect(r.firstBrokenLine).toBe(0);
      expect(r.failures[0]).toEqual({ check: "unparsed_line", line: 0 });
    }
  });

  it("fails without an opening or a closing balance", () => {
    const r = reconcileStatement({ openingMinor: null, closingMinor: null, lines: CLEAN });
    expect(r.ok).toBe(false);
    expect(r.failures).toEqual([{ check: "missing_opening" }, { check: "missing_closing" }]);
  });

  it("a mismatch with a contiguous prior statement fails", () => {
    const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines: CLEAN, prior: { balanceAfterMinor: 90_000n, contiguous: true } });
    expect(r.ok).toBe(false);
    expect(r.failures).toEqual([{ check: "continuity", priorMinor: 90_000n, openingMinor: 100_000n }]);
    expect(r.continuityGap).toBe(false);
  });

  it("a mismatch across a date gap is only flagged", () => {
    const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines: CLEAN, prior: { balanceAfterMinor: 90_000n, contiguous: false } });
    expect(r.ok).toBe(true);
    expect(r.continuityGap).toBe(true);
  });

  it("a matching prior passes", () => {
    const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines: CLEAN, prior: { balanceAfterMinor: 100_000n, contiguous: true } });
    expect(r).toMatchObject({ ok: true, continuityGap: false });
  });

  it("passes when the printed totals equal the sums (out includes fees)", () => {
    const lines = [L("in", 50_000n, 150_000n), L("out", 30_000n, 119_500n, 500n), L("in", 5_500n, 125_000n)];
    const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines, printedTotals: { inMinor: 55_500n, outMinor: 30_500n } });
    expect(r).toEqual({ ok: true, failures: [], firstBrokenLine: null, continuityGap: false });
  });

  it("fails each printed total that disagrees, even when every line runs", () => {
    const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines: CLEAN, printedTotals: { inMinor: 55_001n, outMinor: 29_000n } });
    expect(r.ok).toBe(false);
    expect(r.firstBrokenLine).toBeNull();
    expect(r.failures).toEqual([
      { check: "printed_total", side: "in", expectedMinor: 55_000n, printedMinor: 55_001n },
      { check: "printed_total", side: "out", expectedMinor: 30_000n, printedMinor: 29_000n },
    ]);
  });

  it("skips a printed total that is missing", () => {
    const r = reconcileStatement({ openingMinor: 100_000n, closingMinor: 125_000n, lines: CLEAN, printedTotals: { inMinor: null, outMinor: 30_000n } });
    expect(r.ok).toBe(true);
  });

  it("an empty statement reconciles only when opening equals closing", () => {
    expect(reconcileStatement({ openingMinor: 100_000n, closingMinor: 100_000n, lines: [] }).ok).toBe(true);
    expect(reconcileStatement({ openingMinor: 100_000n, closingMinor: 90_000n, lines: [] }).failures).toEqual([
      { check: "total", expectedMinor: 100_000n, printedMinor: 90_000n },
    ]);
  });
});
