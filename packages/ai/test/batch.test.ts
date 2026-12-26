// B25 step 11: one prompt by batch, with run()'s guarantees (ADR-0051 §4, V08, V229). A fake client: no network, no spend.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { AnthropicLLM } from "../src/anthropic-llm.ts";
import { collectBatch, isTransient, submitBatch, type BatchDeps, type BatchInput, type BatchRead } from "../src/batch.ts";
import { costMicroUsd } from "../src/cost.ts";
import { AiTransportError, CapReached } from "../src/errors.ts";
import { FakeBatchLLM, fakeOk, fakeStop } from "../src/fake-llm.ts";
import type { LLMRequest } from "../src/llm.ts";
import { PromptMismatch } from "../src/run.ts";
import { FixtureEcho, GOOD_ECHO } from "./fixture-schema.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

const SONNET = "claude-sonnet-5-5";
const BIZ = "00000000-0000-4000-8000-000000000001";
const INPUT: BatchInput<typeof GOOD_ECHO> = {
  purpose: "_fixture", promptId: "_fixture@1", schema: FixtureEcho as never, businessId: BIZ,
  job: { queue: "scheduled", msgId: 7 }, extractorVersion: "fixture@1",
};
const ended = (response: ReturnType<typeof fakeOk>): BatchRead => ({ state: "ended", tookMs: 90_000, result: { type: "succeeded", response } });
function setup(reads: ConstructorParameters<typeof FakeBatchLLM>[0] = []) {
  const llm = new FakeBatchLLM(reads), usage = new MemoryUsageStore(), log = memoryLog();
  const deps: BatchDeps = { llm, usage, log, caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n }, now: () => Date.parse("2026-12-15T09:00:00Z"), rand: () => 0.5 };
  return { llm, usage, log, deps };
}
const yes = async () => true;

describe("submitBatch", () => {
  it("sends one request to Sonnet, with no refusal fallback, after the claim", async () => {
    const t = setup();
    expect(await submitBatch(t.deps, { ...INPUT, user: "hi" }, async () => { expect(t.llm.created).toEqual([]); return true; })).toEqual({ batchId: "batch_a" });
    expect(t.llm.created).toHaveLength(1);
    expect(t.llm.created[0]).toMatchObject({ customId: "_fixture", req: { model: SONNET, effort: "medium", serverFallback: false, user: "hi", maxTokens: 4096 } });
    expect(t.usage.rows).toEqual([]); // priced when it is read
  });
  it("over a cap: no claim and no batch (invariant 15)", async () => {
    const t = setup();
    t.usage.spent = { business: 500_000n, global: 0n };
    await expect(submitBatch(t.deps, { ...INPUT, user: "hi" }, () => { throw new Error("claimed"); })).rejects.toBeInstanceOf(CapReached);
    expect(t.llm.created).toEqual([]);
  });
  it("a refused claim creates nothing; the wrong prompt is a programming error", async () => {
    const t = setup();
    expect(await submitBatch(t.deps, { ...INPUT, user: "hi" }, async () => false)).toBeNull();
    await expect(submitBatch(t.deps, { ...INPUT, promptId: "_fixture@9", user: "hi" }, yes)).rejects.toBeInstanceOf(PromptMismatch);
    expect(t.llm.created).toEqual([]);
  });
  it("a failed create is recorded at no cost and thrown, never tried again here", async () => {
    const t = setup();
    t.llm.createErrors = [new AiTransportError({ provider: "anthropic", status: 529, errorClass: "InternalServerError" })];
    await expect(submitBatch(t.deps, { ...INPUT, user: "hi" }, yes)).rejects.toMatchObject({ status: 529 });
    expect(t.usage.rows).toMatchObject([{ outcome: "error", batch: true, costMicroUsd: 0n, modelRequested: SONNET }]);
  });
});

describe("collectBatch", () => {
  it("still running: no row", async () => {
    const t = setup([{ state: "running" }]);
    expect(await collectBatch(t.deps, INPUT, "batch_a")).toEqual({ outcome: "running" });
    expect(t.usage.rows).toEqual([]);
  });
  it("a good answer: the data, and one row at half price", async () => {
    const t = setup([ended(fakeOk(SONNET, GOOD_ECHO, { inputTokens: 3000, outputTokens: 1500 }))]);
    expect(await collectBatch(t.deps, INPUT, "batch_a")).toEqual({ outcome: "ok", data: GOOD_ECHO });
    expect(t.llm.readIds).toEqual(["batch_a"]);
    // 3,000 × 2 + 1,500 × 10 = 21,000 micro-USD live; the plan's USD 0.011 by batch.
    expect(t.usage.rows).toMatchObject([{ batch: true, attempt: 1, outcome: "ok", costMicroUsd: 10_500n, inputTokens: 3000, outputTokens: 1500, latencyMs: 90_000, businessId: BIZ, jobMsgId: 7, modelUsed: SONNET, promptVersion: "_fixture@1" }]);
  });
  it.each([
    ["refused", fakeStop(SONNET, "refusal", "refusal")],
    ["truncated", fakeStop(SONNET, "max_tokens", "max_tokens")],
    ["invalid", fakeStop(SONNET, "complete", "end_turn", "not json")],
    ["invalid", fakeOk(SONNET, { nope: 1 })],
  ])("%s: said so, and still paid for", async (outcome, response) => {
    const t = setup([ended(response)]);
    expect(await collectBatch(t.deps, INPUT, "batch_a")).toEqual({ outcome });
    expect(t.usage.rows).toMatchObject([{ outcome }]);
    expect(t.usage.rows[0]!.costMicroUsd).toBeGreaterThan(0n);
  });
  it.each(["errored", "canceled", "expired", "missing"] as const)("%s: an error row at no cost", async (type) => {
    const t = setup([{ state: "ended", tookMs: 5, result: { type } }]);
    expect(await collectBatch(t.deps, INPUT, "batch_a")).toEqual({ outcome: "error", reason: type });
    expect(t.usage.rows).toMatchObject([{ outcome: "error", costMicroUsd: 0n, batch: true }]);
  });
  it("logs no prompt or answer text (SEC-14)", async () => {
    const t = setup([ended(fakeOk(SONNET, GOOD_ECHO))]);
    await collectBatch(t.deps, INPUT, "batch_a");
    expect(t.log.lines.map((l) => l.event)).toEqual(["ai_attempt"]);
    expect(JSON.stringify(t.log.lines)).not.toContain(JSON.stringify(GOOD_ECHO).slice(1, 20));
  });
});

describe("AnthropicLLM's batch calls", () => {
  const REQ: LLMRequest = { model: SONNET, system: "s", user: "u", schema: FixtureEcho as never, maxTokens: 4096, effort: "medium", serverFallback: false };
  const message = { model: SONNET, stop_reason: "end_turn", content: [{ type: "thinking" }, { type: "text", text: "{}" }], usage: { input_tokens: 10, output_tokens: 5 } };
  function client(status: string, results: unknown[] = []) {
    const calls: unknown[][] = [];
    const batches = {
      create: async (...a: unknown[]) => { calls.push(["create", ...a]); return { id: "msgbatch_x" }; },
      retrieve: async (id: string) => { calls.push(["retrieve", id]); return { processing_status: status, created_at: "2026-12-01T03:00:00Z", ended_at: status === "ended" ? "2026-12-01T03:10:00Z" : null }; },
      results: async () => (async function* () { yield* results; })(),
    };
    return { calls, llm: new AnthropicLLM({ client: { messages: { batches } } as unknown as Anthropic }) };
  }
  it("creates one request, without fallbacks, tools or SDK retries", async () => {
    const c = client("in_progress");
    expect(await c.llm.createBatch("report_comment", REQ)).toBe("msgbatch_x");
    const [, body, options] = c.calls[0] as [string, { requests: { custom_id: string; params: Record<string, unknown> }[] }, unknown];
    expect(options).toEqual({ maxRetries: 0 });
    expect(body.requests.map((r) => r.custom_id)).toEqual(["report_comment"]);
    expect(Object.keys(body.requests[0]!.params).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system"]);
  });
  it("reads its own result by custom_id, whatever the order", async () => {
    const other = { custom_id: "x", result: { type: "errored" } };
    expect(await client("in_progress").llm.readBatch("b", "me", SONNET)).toEqual({ state: "running" });
    expect(await client("canceling").llm.readBatch("b", "me", SONNET)).toEqual({ state: "running" });
    expect(await client("ended", [other, { custom_id: "me", result: { type: "succeeded", message } }]).llm.readBatch("b", "me", SONNET))
      .toMatchObject({ state: "ended", tookMs: 600_000, result: { type: "succeeded", response: { stop: "complete", text: "{}", modelUsed: SONNET } } });
    expect(await client("ended", [{ custom_id: "me", result: { type: "expired" } }]).llm.readBatch("b", "me", SONNET)).toMatchObject({ result: { type: "expired" } });
    expect(await client("ended", [other]).llm.readBatch("b", "me", SONNET)).toMatchObject({ result: { type: "missing" } });
  });
});

it("batch prices round once; a model without a batch price counts in full", () => {
  const at = new Date("2026-12-15T09:00:00Z"), u = (n: number) => ({ inputTokens: n, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });
  const cost = (model: string, n: number) => costMicroUsd(model, u(n), at, undefined, { batch: true }).costMicroUsd;
  expect([cost("claude-haiku-5-5", 10), cost("claude-haiku-5-5", 9)]).toEqual([1n, 0n]); // 0.5 and 0.45 of a micro-USD
  expect(cost("openai/gpt-oss-20b", 1_000_000)).toBe(170_000n);
  expect(cost("claude-sonnet-9", 1_000_000)).toBe(2_000_000n);
});
it("isTransient: only what may pass on its own", () => {
  const at = (status: number | null) => isTransient(new AiTransportError({ provider: "anthropic", status, errorClass: "X" }));
  expect([null, 408, 409, 429, 500, 529].map(at)).toEqual(Array(6).fill(true));
  expect([400, 401, 402, 403, 404, 413].map(at)).toEqual(Array(6).fill(false));
  expect(isTransient(new Error("db"))).toBe(false);
});
