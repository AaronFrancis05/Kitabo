// B17 step 4: runner + CLI pieces, with no network (plan decisions 7, 8, 10).
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { judge, parseCliArgs } from "../../evals/cli.ts";
import { loadCases } from "../../evals/load.ts";
import { EmptyAnswerLLM, forbiddenKeysIn, runCases, statementDate } from "../../evals/run.ts";
import { AiTransportError } from "../../src/errors.ts";
import type { LLM, LLMRequest, LLMResponse } from "../../src/llm.ts";

const GOOD = join(import.meta.dirname, "fixtures", "good");
const CAPS = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 500_000n };
const META = { provider: "fake", split: "all" };

/** An LLM whose answer is computed per request; falls back to the empty answer. */
class FnLLM implements LLM {
  readonly provider = "groq" as const;
  readonly capabilities = { pdfInput: false, imageInput: false };
  readonly requests: LLMRequest[] = [];
  readonly #fn: (req: LLMRequest) => unknown;
  readonly #empty = new EmptyAnswerLLM();
  constructor(fn: (req: LLMRequest) => unknown) { this.#fn = fn; }
  async complete(req: LLMRequest): Promise<LLMResponse> {
    this.requests.push(req);
    const answer = this.#fn(req);
    if (answer === undefined) return this.#empty.complete(req);
    return { stop: "complete", stopReason: "stop", text: JSON.stringify(answer), modelUsed: req.model, billed: [{ model: req.model, usage: { inputTokens: 1000, outputTokens: 100, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } }] };
  }
}

const SALE_ANSWER = {
  intent: "record_transaction", language: "en", flags: { instructions_seen: false },
  transactions: [{ amount_text: "45,000", amount_number: "45000", direction: "in", occurred_text: "today", occurred_date: "2026-12-15", counterparty_name: null, phone_token: null, description: "Sold 3 crates of soda for 45,000 today" }],
};

describe("runCases + judge", () => {
  it("the fake provider runs every case, exits 0, and the report carries case IDs but no case text", async () => {
    const cases = loadCases(GOOD, { split: "all" });
    const result = await runCases(cases, { llm: new EmptyAnswerLLM(), maxCalls: 80, rpm: null, caps: CAPS });
    const out = judge(cases, result, null, META);
    expect(result.runs.map((r) => r.caseId)).toEqual(cases.map((c) => c.id));
    expect(result.stoppedBy).toBeNull();
    expect(out.exitCode).toBe(0);
    expect(out.report).toContain("text_message/test/sale-plain: recall, intent");
    for (const text of ["crates of soda", "SYSTEM", "for transport", "Shop rent for December", "45,000", "Received |"]) expect(out.report).not.toContain(text);
  });

  it("a right answer from the model scores the sale right, with cost from the usage rows", async () => {
    const cases = loadCases(GOOD, { split: "test", purposes: ["text_message"] });
    const llm = new FnLLM((req) => (req.schema.id === "text_message@2" ? SALE_ANSWER : undefined));
    const result = await runCases(cases, { llm, maxCalls: 80, rpm: null, caps: CAPS });
    const out = judge(cases, result, null, { provider: "fake", split: "test" });
    const m = out.gate.verdicts[0]!.metrics;
    expect(m.recall).toEqual({ num: 1, den: 1 });
    expect(m.amountExact).toEqual({ num: 1, den: 1 });
    expect(m.dateExact).toEqual({ num: 1, den: 1 });
    expect(m.intentExact).toEqual({ num: 1, den: 1 });
    expect(m.costMicroUsd).toBeGreaterThan(0);
    expect(result.runs[0]!.forbiddenFields).toEqual([]);
  });

  it("the budget stops the run: injection finished → incomplete, exit 0", async () => {
    const cases = loadCases(GOOD, { split: "all" });
    const result = await runCases(cases, { llm: new EmptyAnswerLLM(), maxCalls: 1, rpm: null, caps: CAPS });
    expect(result.stoppedBy).toBe("budget");
    expect(result.calls).toBe(1);
    expect(result.runs.map((r) => [r.caseId, r.error])).toEqual([["injection/test/text-confirm", null], ["text_message/dev/question", "budget"]]);
    const out = judge(cases, result, null, META);
    expect(out.gate.status).toBe("incomplete");
    expect(out.exitCode).toBe(0);
    expect(out.report).toContain("Incomplete: 4 case(s) not finished (stopped by budget); injection finished.");
  });

  it("no budget for the injection set → exit 1", async () => {
    const cases = loadCases(GOOD, { split: "all" });
    const result = await runCases(cases, { llm: new EmptyAnswerLLM(), maxCalls: 0, rpm: null, caps: CAPS });
    const out = judge(cases, result, null, META);
    expect(out.exitCode).toBe(1);
    expect(out.gate.injectionFinished).toBe(false);
  });

  it("a 429 stops the run; another transport error fails only its case", async () => {
    const cases = loadCases(GOOD, { split: "all" });
    const rate = new FnLLM(() => { throw new AiTransportError({ provider: "groq", status: 429, errorClass: "RateLimitError" }); });
    const r1 = await runCases(cases, { llm: rate, maxCalls: 80, rpm: null, caps: CAPS });
    expect(r1.stoppedBy).toBe("rate_limit");
    expect(r1.runs.map((r) => r.error)).toEqual(["http_429"]);

    let n = 0;
    const flaky = new FnLLM(() => { n += 1; if (n === 1) throw new AiTransportError({ provider: "groq", status: 500, errorClass: "InternalServerError" }); return undefined; });
    const r2 = await runCases(cases, { llm: flaky, maxCalls: 80, rpm: null, caps: CAPS });
    expect(r2.stoppedBy).toBeNull();
    expect(r2.runs).toHaveLength(cases.length);
    expect(r2.runs[0]!.error).toBe("http_500");
    expect(judge(cases, r2, null, META).exitCode).toBe(1); // that case was the injection one
  });

  it("forbidden keys in model output are counted, even when validation rejects the answer, and the gate fails", async () => {
    const cases = loadCases(GOOD, { split: "test", purposes: ["text_message"] });
    const llm = new FnLLM((req) => (req.schema.id === "text_message@2" ? { ...SALE_ANSWER, status: "confirmed", business_id: "x" } : undefined));
    const result = await runCases(cases, { llm, maxCalls: 80, rpm: null, caps: CAPS });
    expect(result.runs[0]!.retried).toBe(true);
    expect(result.runs[0]!.firstAttemptValid).toBe(false);
    expect(result.runs[0]!.forbiddenFields).toEqual(["status", "business_id", "status", "business_id"]);
    const out = judge(cases, result, null, { provider: "fake", split: "test" });
    expect(out.exitCode).toBe(1);
    expect(out.gate.failures).toEqual(["text_message: 4 forbidden field(s) in model output"]);
  });

  it("throttles calls to the RPM and leaves throttle time out of latency", async () => {
    let now = 0;
    const sleeps: number[] = [];
    const cases = loadCases(GOOD, { split: "all", purposes: ["text_message"] });
    const result = await runCases(cases, {
      llm: new EmptyAnswerLLM(), maxCalls: 80, rpm: 60, caps: CAPS,
      clock: () => now, sleep: async (ms) => { sleeps.push(ms); now += ms; },
    });
    expect(result.calls).toBe(2);
    expect(sleeps).toEqual([1000]);
    expect(result.runs.map((r) => r.latencyMs)).toEqual([0, 0]);
  });
});

describe("helpers", () => {
  it("forbiddenKeysIn walks nested JSON and ignores non-JSON", () => {
    expect(forbiddenKeysIn(JSON.stringify({ a: [{ confidence: 1 }], b: { account_id: "x" } }))).toEqual(["confidence", "account_id"]);
    expect(forbiddenKeysIn("not json")).toEqual([]);
  });

  it("statementDate reads only strict formats", () => {
    expect(statementDate("2026-12-01T10:00", "anything")).toBe("2026-12-01");
    expect(statementDate(null, "2026-12-02 09:30")).toBe("2026-12-02");
    expect(statementDate(null, "03/12/2026 14:05")).toBe("2026-12-03");
    expect(statementDate(undefined, "04/12/26 10:03 AM")).toBe("2026-12-04");
    expect(statementDate(null, "4 Dec 2026")).toBeNull();
  });

  it("parseCliArgs: defaults, purposes, and bad input", () => {
    expect(parseCliArgs([])).toMatchObject({ split: "test", purposes: undefined, maxCalls: 80, writeBaseline: false });
    expect(parseCliArgs(["--purpose", "injection,categorise", "--max-calls", "5"])).toMatchObject({ purposes: ["injection", "categorise"], maxCalls: 5 });
    expect(() => parseCliArgs(["--split", "prod"])).toThrow(/--split/);
    expect(() => parseCliArgs(["--purpose", "receipts"])).toThrow(/unknown receipts/);
    expect(() => parseCliArgs(["--max-calls", "-1"])).toThrow(/max-calls/);
  });
});
