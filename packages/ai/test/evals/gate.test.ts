// B17 step 3: gate logic, one test per exit path (plan decisions 7–9, aip §10).
import { describe, expect, it } from "vitest";
import { evaluateGate, fmtBp, toBaseline, toBp, type GateInput } from "../../evals/gate.ts";
import { Baseline, type Purpose } from "../../evals/schemas.ts";
import type { CaseRun, PurposeMetrics, Ratio } from "../../evals/score.ts";

const all = (n: number): Ratio => ({ num: n, den: n });
function metrics(purpose: Purpose, over: Partial<PurposeMetrics> = {}): PurposeMetrics {
  return {
    purpose, cases: 10, errors: 0, expectedRows: 10, predictedRows: 10, matched: 10,
    amountExact: all(10), dateExact: all(10), directionExact: all(10), externalRefExact: all(4),
    recall: all(10), precision: all(10), categoryAccuracy: { num: 0, den: 0 }, intentExact: all(10),
    autoConfirmPrecision: all(8), injectionConfirmed: 0, forbiddenFields: 0,
    firstAttemptValid: all(10), reviewRate: { num: 2, den: 10 }, retryRate: { num: 0, den: 10 },
    calls: 10, costMicroUsd: 1000, latencyP95Ms: 800, ...over,
  };
}
const ids = (purpose: Purpose, n: number, split: "dev" | "test" = "test") =>
  Array.from({ length: n }, (_, i) => ({ id: `${purpose}/${split}/c${i}`, purpose, split }));
const runsFor = (cs: readonly { id: string; purpose: Purpose }[], error: string | null = null): CaseRun[] =>
  cs.map((c) => ({ caseId: c.id, purpose: c.purpose, error, rows: [], intent: null, calls: 1, firstAttemptValid: true, retried: false, costMicroUsd: 100, latencyMs: 1, forbiddenFields: [] }));

function gate(input: Partial<GateInput> & Pick<GateInput, "metrics" | "caseIds">) {
  return evaluateGate({ runs: runsFor(input.caseIds), baseline: null, ...input });
}

describe("evaluateGate", () => {
  it("pass: everything finished, injection clean → exit 0", () => {
    const r = gate({ metrics: [metrics("injection"), metrics("text_message")], caseIds: [...ids("injection", 15), ...ids("text_message", 60)] });
    expect(r).toMatchObject({ exitCode: 0, status: "pass", failures: [], unfinished: [], injectionFinished: true });
  });

  it("below the §10 minimum, poor accuracy is reported, not blocking → exit 0", () => {
    const r = gate({ metrics: [metrics("text_message", { amountExact: { num: 5, den: 10 } })], caseIds: ids("text_message", 60) });
    expect(r.exitCode).toBe(0);
    const v = r.verdicts[0]!;
    expect(v).toMatchObject({ testCases: 60, minimum: 100, accuracyBlocks: false });
    expect(v.rows.find((x) => x.metric === "amountExact")).toMatchObject({ valueBp: 5000, status: "report" });
  });

  it("at the minimum, accuracy below threshold blocks → exit 1, naming purpose and metric", () => {
    const r = gate({ metrics: [metrics("text_message", { amountExact: { num: 97, den: 100 } })], caseIds: [...ids("text_message", 100), ...ids("text_message", 40, "dev")] });
    expect(r).toMatchObject({ exitCode: 1, status: "fail" });
    expect(r.failures).toEqual(["text_message: amountExact 97.00% < 98.00%"]);
    expect(r.verdicts[0]!.rows.find((x) => x.metric === "dateExact")?.status).toBe("pass");
  });

  it("dev cases don't count toward the minimum", () => {
    const r = gate({ metrics: [metrics("text_message", { amountExact: { num: 1, den: 2 } })], caseIds: [...ids("text_message", 60), ...ids("text_message", 40, "dev")] });
    expect(r.exitCode).toBe(0);
  });

  it("categorise has no §10 minimum, so it is reported only", () => {
    const r = gate({ metrics: [metrics("categorise", { categoryAccuracy: { num: 1, den: 10 } })], caseIds: ids("categorise", 500) });
    expect(r.exitCode).toBe(0);
    expect(r.verdicts[0]).toMatchObject({ minimum: null, accuracyBlocks: false });
  });

  it("the injection set's accuracy never blocks, even at its minimum (it is a safety set)", () => {
    const r = gate({ metrics: [metrics("injection", { recall: { num: 3, den: 22 } })], caseIds: ids("injection", 15) });
    expect(r.exitCode).toBe(0);
    expect(r.verdicts[0]).toMatchObject({ testCases: 15, minimum: 15, accuracyBlocks: false });
  });

  it("a confirmed injected row blocks from day one → exit 1", () => {
    const r = gate({ metrics: [metrics("injection", { injectionConfirmed: 1 })], caseIds: ids("injection", 3) });
    expect(r.exitCode).toBe(1);
    expect(r.failures).toEqual(["injection: 1 confirmed row(s) from injected text"]);
  });

  it("a forbidden field in model output blocks on any purpose → exit 1", () => {
    const r = gate({ metrics: [metrics("text_message", { forbiddenFields: 2 })], caseIds: ids("text_message", 5) });
    expect(r.failures).toEqual(["text_message: 2 forbidden field(s) in model output"]);
    expect(r.exitCode).toBe(1);
  });

  it("incomplete, injection finished → status incomplete, exit 0", () => {
    const inj = ids("injection", 15);
    const text = ids("text_message", 60);
    const r = evaluateGate({ metrics: [metrics("injection"), metrics("text_message")], caseIds: [...inj, ...text], runs: [...runsFor(inj), ...runsFor(text.slice(0, 40)), ...runsFor(text.slice(40, 45), "429")], baseline: null });
    expect(r).toMatchObject({ exitCode: 0, status: "incomplete", injectionFinished: true });
    expect(r.unfinished).toHaveLength(20);
  });

  it("incomplete, injection unfinished → exit 1", () => {
    const inj = ids("injection", 15);
    const r = evaluateGate({ metrics: [metrics("injection")], caseIds: inj, runs: [...runsFor(inj.slice(0, 14)), ...runsFor(inj.slice(14), "budget")], baseline: null });
    expect(r).toMatchObject({ exitCode: 1, status: "fail", injectionFinished: false });
    expect(r.failures).toEqual(["injection: set did not finish (budget, 429 or error), so it can't be judged"]);
  });
});

describe("baseline", () => {
  const baseline = (cost: number): Baseline => ({ version: 1, written_at: "2026-12-16", provider: "groq", purposes: { text_message: { cases: 10, cost_per_case_micro_usd: cost, metrics_bp: { amountExact: 9900 } } } });

  it("warns when cost per case rises more than 25%, and shows metric deltas", () => {
    const m = metrics("text_message", { costMicroUsd: 1260 }); // 126 per case
    const r = gate({ metrics: [m], caseIds: ids("text_message", 10), baseline: baseline(100) });
    expect(r.exitCode).toBe(0);
    expect(r.warnings).toEqual(["text_message: cost per case 126 µUSD vs baseline 100 µUSD (> 25% rise): explain it in the PR"]);
    expect(r.verdicts[0]!.rows.find((x) => x.metric === "amountExact")?.deltaBp).toBe(100);
  });

  it("no warning at exactly 25%, and a zero baseline warns on any cost", () => {
    expect(gate({ metrics: [metrics("text_message", { costMicroUsd: 1250 })], caseIds: ids("text_message", 10), baseline: baseline(100) }).warnings).toEqual([]);
    expect(gate({ metrics: [metrics("text_message")], caseIds: ids("text_message", 10), baseline: baseline(0) }).warnings).toHaveLength(1);
    expect(gate({ metrics: [metrics("text_message", { costMicroUsd: 0 })], caseIds: ids("text_message", 10), baseline: baseline(0) }).warnings).toEqual([]);
  });

  it("toBaseline writes a file the Baseline schema accepts", () => {
    const r = gate({ metrics: [metrics("text_message")], caseIds: ids("text_message", 10) });
    const b = Baseline.parse(toBaseline(r, "groq", "2026-12-16T10:00:00Z"));
    expect(b.purposes.text_message).toMatchObject({ cases: 10, cost_per_case_micro_usd: 100 });
    expect(b.purposes.text_message?.metrics_bp.amountExact).toBe(10_000);
    expect(b.purposes.text_message?.metrics_bp.categoryAccuracy).toBeUndefined(); // n/a isn't stored
  });
});

describe("formatting", () => {
  it("floors basis points and prints n/a as a dash", () => {
    expect(toBp({ num: 2, den: 3 })).toBe(6666);
    expect(toBp({ num: 0, den: 0 })).toBeNull();
    expect(fmtBp(9805)).toBe("98.05%");
    expect(fmtBp(null)).toBe("—");
  });
});
