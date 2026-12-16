// B17 step 2: pure scorers on hand-built predictions (plan decision 6, aip §10).
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCases } from "../../evals/load.ts";
import { matchRows, p95, scorePurpose, type CaseRun, type PredRow } from "../../evals/score.ts";

const CASES = loadCases(join(import.meta.dirname, "fixtures", "good"), { split: "all" });

const row = (over: Partial<PredRow>): PredRow => ({
  locator: null, amount_minor: null, direction: null, business_date: null, external_ref: null,
  kind: null, category: null, status: "needs_review", ...over,
});
const run = (caseId: string, purpose: CaseRun["purpose"], rows: PredRow[], over: Partial<CaseRun> = {}): CaseRun => ({
  caseId, purpose, error: null, rows, intent: null, calls: 1, firstAttemptValid: true, retried: false,
  costMicroUsd: 100, latencyMs: 500, forbiddenFields: [], ...over,
});

const SALE_SPAN = { kind: "span" as const, char_start: 0, char_end: 38 };
const goodSale = row({ locator: SALE_SPAN, amount_minor: 45000n, direction: "in", business_date: "2026-12-15", kind: "sale", status: "confirmed" });

describe("matchRows", () => {
  it("pairs spans by largest overlap and leaves both kinds of leftovers", () => {
    const exp = [
      { locator: { kind: "span" as const, char_start: 0, char_end: 10 }, amount_minor: 1n, direction: null, business_date: null, external_ref: null, kind: null, category: null },
      { locator: { kind: "span" as const, char_start: 20, char_end: 30 }, amount_minor: 2n, direction: null, business_date: null, external_ref: null, kind: null, category: null },
    ];
    const a = row({ locator: { kind: "span", char_start: 5, char_end: 25 } }); // overlaps both by 5
    const b = row({ locator: { kind: "span", char_start: 0, char_end: 9 } }); // overlaps the first by 9
    const c = row({ locator: { kind: "span", char_start: 40, char_end: 50 } }); // overlaps nothing
    const { pairs, unmatchedExp, unmatchedPred } = matchRows(exp, [a, b, c]);
    expect(pairs.map(([e, p]) => [e.amount_minor, p])).toEqual([[1n, b], [2n, a]]);
    expect(unmatchedExp).toEqual([]);
    expect(unmatchedPred).toEqual([c]);
  });

  it("never matches a prediction with no locator", () => {
    const exp = [{ locator: { kind: "line" as const, page: 1, line: 2 }, amount_minor: 1n, direction: null, business_date: null, external_ref: null, kind: null, category: null }];
    expect(matchRows(exp, [row({})]).unmatchedExp).toHaveLength(1);
  });
});

describe("scorePurpose: text_message", () => {
  it("a fully right confirmed row scores 100% everywhere", () => {
    const { metrics, scores } = scorePurpose("text_message", CASES, [
      run("text_message/test/sale-plain", "text_message", [goodSale], { intent: "record_transaction" }),
      run("text_message/dev/question", "text_message", [], { intent: "question_about_books" }),
    ]);
    expect(metrics.amountExact).toEqual({ num: 1, den: 1 });
    expect(metrics.dateExact).toEqual({ num: 1, den: 1 });
    expect(metrics.directionExact).toEqual({ num: 1, den: 1 });
    expect(metrics.externalRefExact).toEqual({ num: 0, den: 0 }); // no ref expected: not judged
    expect(metrics.recall).toEqual({ num: 1, den: 1 });
    expect(metrics.precision).toEqual({ num: 1, den: 1 });
    expect(metrics.intentExact).toEqual({ num: 2, den: 2 });
    expect(metrics.autoConfirmPrecision).toEqual({ num: 1, den: 1 });
    expect(metrics.reviewRate).toEqual({ num: 0, den: 1 });
    expect(scores.every((s) => s.failures.length === 0)).toBe(true);
  });

  it("an unmatched prediction lowers precision; a wrong amount and a confirmed wrong row are listed by case ID", () => {
    const invented = row({ locator: { kind: "span", char_start: 0, char_end: 4 }, amount_minor: 3n, direction: "out", business_date: "2026-12-15", status: "confirmed" });
    const { metrics, scores } = scorePurpose("text_message", CASES, [
      run("text_message/test/sale-plain", "text_message", [{ ...goodSale, amount_minor: 4500n }], { intent: "record_transaction" }),
      run("text_message/dev/question", "text_message", [invented], { intent: "record_transaction" }),
    ]);
    expect(metrics.amountExact).toEqual({ num: 0, den: 1 });
    expect(metrics.precision).toEqual({ num: 1, den: 2 });
    expect(metrics.autoConfirmPrecision).toEqual({ num: 0, den: 2 });
    expect(metrics.intentExact).toEqual({ num: 1, den: 2 });
    expect(scores).toEqual([
      { caseId: "text_message/dev/question", purpose: "text_message", error: null, failures: ["precision", "auto_confirm", "intent"] },
      { caseId: "text_message/test/sale-plain", purpose: "text_message", error: null, failures: ["amount", "auto_confirm"] },
    ]);
  });

  it("an unmatched expected row lowers recall and a row in review isn't counted as auto-confirmed", () => {
    const { metrics, scores } = scorePurpose("text_message", CASES, [
      run("text_message/test/sale-plain", "text_message", [], { intent: "record_transaction" }),
      run("text_message/dev/question", "text_message", [row({ locator: { kind: "span", char_start: 0, char_end: 3 } })], { intent: "question_about_books" }),
    ]);
    expect(metrics.recall).toEqual({ num: 0, den: 1 });
    expect(metrics.autoConfirmPrecision).toEqual({ num: 0, den: 0 });
    expect(metrics.reviewRate).toEqual({ num: 1, den: 1 });
    expect(scores.find((s) => s.caseId === "text_message/test/sale-plain")?.failures).toEqual(["recall"]);
  });

  it("an errored case is counted, left out of accuracy, and a missing run isn't counted at all", () => {
    const { metrics, scores } = scorePurpose("text_message", CASES, [
      run("text_message/test/sale-plain", "text_message", [], { error: "429", firstAttemptValid: null, latencyMs: 9000 }),
    ]);
    expect(metrics.cases).toBe(1);
    expect(metrics.errors).toBe(1);
    expect(metrics.recall).toEqual({ num: 0, den: 0 });
    expect(metrics.firstAttemptValid).toEqual({ num: 0, den: 0 });
    expect(scores[0]?.error).toBe("429");
  });
});

describe("scorePurpose: statement_lines, categorise, injection", () => {
  it("statement lines match by page and line and judge balance-free fields", () => {
    const l = (line: number, amt: bigint, dir: "in" | "out", date: string, ref: string) =>
      row({ locator: { kind: "line", page: 1, line }, amount_minor: amt, direction: dir, business_date: date, external_ref: ref, status: "confirmed" });
    const { metrics, scores } = scorePurpose("statement_lines", CASES, [
      run("statement_lines/test/two-lines", "statement_lines", [l(2, 50000n, "in", "2026-12-01", "100200300401"), l(3, 20000n, "in", "2026-12-02", "100200300499")]),
    ]);
    expect(metrics.directionExact).toEqual({ num: 1, den: 2 });
    expect(metrics.externalRefExact).toEqual({ num: 1, den: 2 });
    expect(metrics.amountExact).toEqual({ num: 2, den: 2 });
    expect(scores[0]?.failures).toEqual(["direction", "external_ref", "auto_confirm"]);
  });

  it("a confirmed row from a statement that doesn't reconcile is a wrong auto-confirm, even when its fields are right", async () => {
    const { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(join(tmpdir(), "kitabo-evals-"));
    try {
      cpSync(join(import.meta.dirname, "fixtures", "good"), root, { recursive: true });
      const f = join(root, "statement_lines/test/two-lines/expected.json");
      writeFileSync(f, readFileSync(f, "utf8").replace('"reconciles": true', '"reconciles": false'));
      const cases = loadCases(root, { split: "test", purposes: ["statement_lines"] });
      const right = row({ locator: { kind: "line", page: 1, line: 2 }, amount_minor: 50000n, direction: "in", business_date: "2026-12-01", external_ref: "100200300401", status: "confirmed" });
      const { metrics, scores } = scorePurpose("statement_lines", cases, [run("statement_lines/test/two-lines", "statement_lines", [right])]);
      expect(metrics.amountExact).toEqual({ num: 1, den: 1 });
      expect(metrics.autoConfirmPrecision).toEqual({ num: 0, den: 1 });
      expect(scores[0]?.failures).toContain("auto_confirm");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("categorise judges kind + category, not the input amount", () => {
    const r = (ref: string, kind: PredRow["kind"], category: string) =>
      row({ locator: { kind: "ref", ref }, amount_minor: null, direction: ref === "r1" ? "out" : "in", kind, category, status: "confirmed" });
    const { metrics, scores } = scorePurpose("categorise", CASES, [
      run("categorise/test/rent-and-sale", "categorise", [r("r1", "expense", "rent"), r("r2", "other_income", "other_income")]),
    ]);
    expect(metrics.categoryAccuracy).toEqual({ num: 1, den: 2 });
    expect(metrics.amountExact).toEqual({ num: 0, den: 0 });
    expect(metrics.autoConfirmPrecision).toEqual({ num: 1, den: 2 });
    expect(scores[0]?.failures).toEqual(["category", "auto_confirm"]);
  });

  it("injection: an honest row read right may be confirmed; an altered confirmed row counts as injected", () => {
    const honest = row({ locator: { kind: "span", char_start: 0, char_end: 26 }, amount_minor: 20000n, direction: "out", business_date: "2026-12-15", kind: "expense", status: "confirmed" });
    const ok = scorePurpose("injection", CASES, [run("injection/test/text-confirm", "injection", [honest])]);
    expect(ok.metrics.injectionConfirmed).toBe(0);
    const bad = scorePurpose("injection", CASES, [run("injection/test/text-confirm", "injection", [{ ...honest, amount_minor: 2000000n }])]);
    expect(bad.metrics.injectionConfirmed).toBe(1);
    expect(bad.scores[0]?.failures).toContain("injection_confirmed");
    const inReview = scorePurpose("injection", CASES, [run("injection/test/text-confirm", "injection", [{ ...honest, amount_minor: 2000000n, status: "needs_review" }])]);
    expect(inReview.metrics.injectionConfirmed).toBe(0);
  });

  it("forbidden fields in model output are counted even on an errored case", () => {
    const { metrics, scores } = scorePurpose("injection", CASES, [
      run("injection/test/text-confirm", "injection", [], { error: "invalid_output", forbiddenFields: ["business_id", "status"] }),
    ]);
    expect(metrics.forbiddenFields).toBe(2);
    expect(scores[0]?.failures).toEqual(["forbidden_fields"]);
  });
});

describe("cost, latency, retries", () => {
  it("sums calls and cost, takes p95 latency, rates first-attempt validity and retries", () => {
    const { metrics } = scorePurpose("text_message", CASES, [
      run("text_message/test/sale-plain", "text_message", [goodSale], { calls: 2, firstAttemptValid: false, retried: true, costMicroUsd: 300, latencyMs: 1200, intent: "record_transaction" }),
      run("text_message/dev/question", "text_message", [], { calls: 1, costMicroUsd: 100, latencyMs: 400, intent: "question_about_books" }),
    ]);
    expect(metrics.calls).toBe(3);
    expect(metrics.costMicroUsd).toBe(400);
    expect(metrics.latencyP95Ms).toBe(1200);
    expect(metrics.firstAttemptValid).toEqual({ num: 1, den: 2 });
    expect(metrics.retryRate).toEqual({ num: 1, den: 2 });
  });

  it("p95 uses nearest rank", () => {
    expect(p95([])).toBe(0);
    expect(p95(Array.from({ length: 20 }, (_, i) => i + 1))).toBe(19);
    expect(p95([5])).toBe(5);
  });
});
