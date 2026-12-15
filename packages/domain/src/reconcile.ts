// Statement reconciliation (domain.md §8, aip §8, ADR-0010, invariant 7). Pure bigint maths on
// amounts that code has already parsed: the three checks, and where the first one broke.
// One statement is one currency, so plain minor units are enough here.
// A statement is never "mostly" reconciled: any failure means every line goes to review.

export interface ReconcileLine {
  direction: "in" | "out";
  /** Parsed by code; null when the printed text didn't parse (the line can't reconcile). */
  amountMinor: bigint | null;
  /** A fee printed on the same line (0n when none); null when printed but unparsable. */
  feeMinor: bigint | null;
  balanceAfterMinor: bigint | null;
}

export interface ReconcileInput {
  openingMinor: bigint | null;
  closingMinor: bigint | null;
  lines: readonly ReconcileLine[];
  /**
   * The last known balance_after at or before this statement's start, if any (check 3).
   * `contiguous`: the earlier statement ends where this one starts, so a mismatch is an error;
   * across a date gap it is only flagged (domain.md §8 "gaps flagged, not errors").
   */
  prior?: { balanceAfterMinor: bigint; contiguous: boolean } | null;
  /**
   * Totals the statement prints for itself (e.g. Airtel's "Total Money Credited/Debited"), if any.
   * Money out counts the fee: a debit as printed already includes it.
   */
  printedTotals?: { inMinor: bigint | null; outMinor: bigint | null } | null;
}

export type ReconcileFailure =
  | { check: "unparsed_line"; line: number }
  | { check: "running"; line: number; expectedMinor: bigint; printedMinor: bigint }
  | { check: "missing_opening" }
  | { check: "missing_closing" }
  | { check: "total"; expectedMinor: bigint; printedMinor: bigint }
  | { check: "continuity"; priorMinor: bigint; openingMinor: bigint }
  | { check: "printed_total"; side: "in" | "out"; expectedMinor: bigint; printedMinor: bigint };

export interface ReconcileResult {
  ok: boolean;
  failures: ReconcileFailure[];
  /** Index of the first line where the running check (or parsing) broke; null if none did. */
  firstBrokenLine: number | null;
  /** The opening differs from a non-contiguous prior balance: flagged, not a failure. */
  continuityGap: boolean;
}

/** The line's effect on the balance: +amount in, −amount out, minus a fee printed on the same line. */
export function lineDeltaMinor(line: ReconcileLine): bigint | null {
  if (line.amountMinor === null || line.feeMinor === null) return null;
  return (line.direction === "in" ? line.amountMinor : -line.amountMinor) - line.feeMinor;
}

export function reconcileStatement(input: ReconcileInput): ReconcileResult {
  const failures: ReconcileFailure[] = [];
  let firstBrokenLine: number | null = null;
  const broke = (i: number) => {
    if (firstBrokenLine === null) firstBrokenLine = i;
  };

  const opening = input.openingMinor;
  if (opening === null) failures.push({ check: "missing_opening" });

  // 1. Running check: balance_before ± amount = balance_after, line by line. After a break,
  // carry on from the printed balance so each later line is judged on its own.
  let before = opening;
  let total: bigint | null = opening;
  input.lines.forEach((line, i) => {
    const delta = lineDeltaMinor(line);
    if (delta === null || line.balanceAfterMinor === null) {
      failures.push({ check: "unparsed_line", line: i });
      broke(i);
      total = null;
      before = line.balanceAfterMinor;
      return;
    }
    if (total !== null) total += delta;
    if (before !== null && before + delta !== line.balanceAfterMinor) {
      failures.push({ check: "running", line: i, expectedMinor: before + delta, printedMinor: line.balanceAfterMinor });
      broke(i);
    }
    before = line.balanceAfterMinor;
  });

  // 2. Total check: O + Σ in − Σ out (net of embedded fees) = C.
  if (input.closingMinor === null) failures.push({ check: "missing_closing" });
  else if (total !== null && total !== input.closingMinor) {
    failures.push({ check: "total", expectedMinor: total, printedMinor: input.closingMinor });
  }

  // 3. Continuity with the last known balance.
  let continuityGap = false;
  const prior = input.prior ?? null;
  if (prior && opening !== null && prior.balanceAfterMinor !== opening) {
    if (prior.contiguous) failures.push({ check: "continuity", priorMinor: prior.balanceAfterMinor, openingMinor: opening });
    else continuityGap = true;
  }

  // 4. The statement's own printed totals, when every line parsed.
  const printed = input.printedTotals ?? null;
  const allParsed = input.lines.every((l) => l.amountMinor !== null && l.feeMinor !== null);
  if (printed && allParsed) {
    let sumIn = 0n;
    let sumOut = 0n;
    for (const l of input.lines) {
      if (l.direction === "in") sumIn += l.amountMinor!;
      else sumOut += l.amountMinor!;
      sumOut += l.feeMinor!;
    }
    if (printed.inMinor !== null && printed.inMinor !== sumIn) {
      failures.push({ check: "printed_total", side: "in", expectedMinor: sumIn, printedMinor: printed.inMinor });
    }
    if (printed.outMinor !== null && printed.outMinor !== sumOut) {
      failures.push({ check: "printed_total", side: "out", expectedMinor: sumOut, printedMinor: printed.outMinor });
    }
  }

  return { ok: failures.length === 0, failures, firstBrokenLine, continuityGap };
}
