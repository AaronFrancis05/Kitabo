import { describe, expect, it } from "vitest";
import type { Caps } from "../src/caps.ts";
import { AiTransportError, CapReached } from "../src/errors.ts";
import { FakeLLM, fakeOk, fakeStop, type FakeStep } from "../src/fake-llm.ts";
import type { Provider } from "../src/llm.ts";
import { ROUTES } from "../src/providers.ts";
import { PromptMismatch, run, type AiDeps, type RunInput } from "../src/run.ts";
import { FixtureEcho, GOOD_ECHO } from "./fixture-schema.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

const BIZ = "00000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-12-15T09:00:00Z");
const CAPS: Caps = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n };
const INPUT: RunInput<typeof GOOD_ECHO> = {
  purpose: "_fixture", promptId: "_fixture@1", schema: FixtureEcho as never, user: "<document id=\"x\">hi</document>",
  businessId: BIZ, sourceId: null, job: { queue: "ai_extract", msgId: 7 }, extractorVersion: "fixture@1",
};

function setup(provider: Provider, script: FakeStep[]) {
  const llm = new FakeLLM(script, provider);
  const usage = new MemoryUsageStore();
  const log = memoryLog();
  const deps: AiDeps = { llm, usage, caps: CAPS, log, now: () => NOW, rand: () => 0.5 };
  return { llm, usage, log, deps };
}

describe.each(["anthropic", "groq"] as const)("run() on %s", (provider) => {
  const { first, retry } = ROUTES[provider];
  const ok = (m = first.model) => fakeOk(m, GOOD_ECHO);

  it("returns ok from the first model with one usage row", async () => {
    const t = setup(provider, [ok()]);
    const r = await run(t.deps, INPUT);
    expect(r).toEqual({ outcome: "ok", data: GOOD_ECHO, attempts: 1, modelUsed: first.model, promptVersion: "_fixture@1" });
    expect(t.llm.requests).toHaveLength(1);
    expect(t.llm.requests[0]).toMatchObject({ model: first.model, effort: first.effort, serverFallback: false, maxTokens: 4096 });
    expect(t.usage.rows).toHaveLength(1);
    expect(t.usage.rows[0]).toMatchObject({
      businessId: BIZ, jobQueue: "ai_extract", jobMsgId: 7, purpose: "_fixture", attempt: 1, modelRequested: first.model,
      modelUsed: first.model, promptVersion: "_fixture@1", extractorVersion: "fixture@1", outcome: "ok", batch: false,
      inputTokens: 1000, outputTokens: 100,
    });
    expect(t.usage.rows[0]!.costMicroUsd).toBeGreaterThan(0n);
  });

  it("a refusal returns refused and never calls the retry model", async () => {
    const t = setup(provider, [fakeStop(first.model, "refusal", "refusal")]);
    expect(await run(t.deps, INPUT)).toMatchObject({ outcome: "refused", attempts: 1 });
    expect(t.llm.requests).toHaveLength(1);
    expect(t.usage.rows.map((r) => r.outcome)).toEqual(["refused"]);
  });

  it("max_tokens returns truncated without a retry (the caller splits the chunk)", async () => {
    const t = setup(provider, [fakeStop(first.model, "max_tokens", "max_tokens")]);
    expect(await run(t.deps, INPUT)).toMatchObject({ outcome: "truncated", attempts: 1 });
    expect(t.llm.requests).toHaveLength(1);
  });

  it.each([
    ["output that is not JSON", fakeStop("m", "complete", "end_turn", "not json")],
    ["no text", fakeStop("m", "complete", "end_turn", null)],
    ["an unknown stop signal", fakeStop("m", "invalid", "tool_use")],
    ["parsed but out of bounds", fakeOk("m", { ...GOOD_ECHO, word_count: -3 })],
    ["parsed but with an extra key", fakeOk("m", { ...GOOD_ECHO, tenant: "other" })],
    ["a bad enum", fakeOk("m", { ...GOOD_ECHO, language: "fr" })],
  ])("%s on the first model → one retry on %s, ok", async (_name, bad) => {
    const t = setup(provider, [bad, ok(retry.model)]);
    const r = await run(t.deps, INPUT);
    expect(r).toMatchObject({ outcome: "ok", attempts: 2, modelUsed: retry.model });
    expect(t.llm.requests.map((q) => [q.model, q.effort, q.serverFallback])).toEqual([
      [first.model, first.effort, false], [retry.model, retry.effort, retry.serverFallback],
    ]);
    expect(t.usage.rows.map((x) => [x.attempt, x.outcome])).toEqual([[1, "invalid"], [2, "ok"]]);
  });

  it("invalid twice → invalid (to review), two rows, no third call", async () => {
    const t = setup(provider, [fakeOk(first.model, {}), fakeOk(retry.model, {})]);
    expect(await run(t.deps, INPUT)).toMatchObject({ outcome: "invalid", attempts: 2 });
    expect(t.llm.requests).toHaveLength(2);
    expect(t.usage.rows.map((x) => x.outcome)).toEqual(["invalid", "invalid"]);
  });

  it("a refusal on the retry model returns refused", async () => {
    const t = setup(provider, [fakeOk(first.model, {}), fakeStop(retry.model, "refusal", "refusal")]);
    expect(await run(t.deps, INPUT)).toMatchObject({ outcome: "refused", attempts: 2 });
  });

  it("a transport error records an error row (0 tokens, 0 cost) and rethrows", async () => {
    const boom = new AiTransportError({ provider, status: 503, errorClass: "InternalServerError" });
    const t = setup(provider, [{ throws: boom }]);
    await expect(run(t.deps, INPUT)).rejects.toBe(boom);
    expect(t.usage.rows).toHaveLength(1);
    expect(t.usage.rows[0]).toMatchObject({ outcome: "error", modelUsed: null, inputTokens: 0, outputTokens: 0, costMicroUsd: 0n });
  });

  it("a transport error on the retry keeps the first row and adds an error row", async () => {
    const boom = new AiTransportError({ provider, status: 429, errorClass: "RateLimitError" });
    const t = setup(provider, [fakeOk(first.model, {}), { throws: boom }]);
    await expect(run(t.deps, INPUT)).rejects.toBe(boom);
    expect(t.usage.rows.map((x) => [x.attempt, x.outcome])).toEqual([[1, "invalid"], [2, "error"]]);
  });
});

describe("run(): caps, costs, logs and wiring", () => {
  it("makes no model call and records nothing when the cap is reached (inv. 15)", async () => {
    const t = setup("anthropic", [fakeOk("claude-haiku-5-5", GOOD_ECHO)]);
    t.usage.spent = { business: 500_000n, global: 500_000n };
    const err = await run(t.deps, INPUT).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CapReached);
    expect(t.llm.requests).toHaveLength(0);
    expect(t.usage.rows).toHaveLength(0);
  });

  it("checks the cap again before the retry", async () => {
    const t = setup("anthropic", [fakeOk("claude-haiku-5-5", {})]);
    let calls = 0;
    t.usage.spentToday = async () => (++calls === 1 ? { business: 0n, global: 0n } : { business: 600_000n, global: 600_000n });
    await expect(run(t.deps, INPUT)).rejects.toBeInstanceOf(CapReached);
    expect(t.llm.requests).toHaveLength(1);
    expect(t.usage.rows.map((r) => r.outcome)).toEqual(["invalid"]);
  });

  it("throws (no model call) when the cap check itself fails", async () => {
    const t = setup("groq", [fakeOk("openai/gpt-oss-20b", GOOD_ECHO)]);
    t.usage.failSpent = true;
    await expect(run(t.deps, INPUT)).rejects.toThrow("db down");
    expect(t.llm.requests).toHaveLength(0);
  });

  it("returns the paid-for answer when the usage write fails, and logs it", async () => {
    const t = setup("anthropic", [fakeOk("claude-haiku-5-5", GOOD_ECHO)]);
    t.usage.failRecord = true;
    expect(await run(t.deps, INPUT)).toMatchObject({ outcome: "ok" });
    expect(t.log.lines.some((l) => l.event === "ai_usage_write_failed" && l.level === "error")).toBe(true);
  });

  it("prices each billed part at its own model, and an unknown model at the max with a log", async () => {
    const t = setup("anthropic", [
      fakeOk("claude-haiku-5-5", {}),
      {
        stop: "complete", stopReason: "end_turn", text: JSON.stringify(GOOD_ECHO), modelUsed: "claude-sonnet-x",
        billed: [
          { model: "claude-sonnet-5-5", usage: { inputTokens: 1_000_000, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } },
          { model: "claude-sonnet-x", usage: { inputTokens: 0, outputTokens: 100_000, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } },
        ],
      },
    ]);
    await run(t.deps, INPUT);
    const row = t.usage.rows[1]!;
    expect(row.costMicroUsd).toBe(2_000_000n + 1_000_000n); // Sonnet input + max output price × 0.1 MTok
    expect(row).toMatchObject({ inputTokens: 1_000_000, outputTokens: 100_000, modelUsed: "claude-sonnet-x" });
    expect(t.log.lines).toContainEqual({ level: "warn", event: "ai_price_unknown", fields: { model: "claude-sonnet-x" } });
  });

  it("logs no prompt, document or output text (inv. 12)", async () => {
    const t = setup("anthropic", [fakeOk("claude-haiku-5-5", { ...GOOD_ECHO, amount_text: "SECRET-OUT" })]);
    await run(t.deps, { ...INPUT, user: "<document>SECRET-DOC</document>" });
    const dump = JSON.stringify(t.log.lines);
    expect(dump).not.toMatch(/SECRET-DOC|SECRET-OUT|careful reading assistant/);
    expect(t.log.lines.find((l) => l.event === "ai_attempt")!.fields).toEqual({
      purpose: "_fixture", attempt: 1, model_requested: "claude-haiku-5-5", model_used: "claude-haiku-5-5", outcome: "ok",
      stop_reason: "end_turn", input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
      cost_micro_usd: "150", latency_ms: 0,
    });
  });

  it("sends the compiled system prompt and the caller's user turn unchanged", async () => {
    const t = setup("anthropic", [fakeOk("claude-haiku-5-5", GOOD_ECHO)]);
    await run(t.deps, INPUT);
    expect(t.llm.requests[0]!.system).toMatch(/^You are a careful reading assistant/);
    expect(t.llm.requests[0]!.user).toBe(INPUT.user);
  });

  it.each([
    ["an unknown prompt", { promptId: "_fixture@9" }],
    ["a purpose mismatch", { purpose: "receipt" }],
    ["a schema mismatch", { schema: { ...FixtureEcho, id: "other@1" } }],
  ])("throws PromptMismatch on %s, before any call", async (_n, over) => {
    const t = setup("anthropic", [fakeOk("claude-haiku-5-5", GOOD_ECHO)]);
    await expect(run(t.deps, { ...INPUT, ...(over as object) })).rejects.toBeInstanceOf(PromptMismatch);
    expect(t.llm.requests).toHaveLength(0);
    expect(t.usage.sinces).toHaveLength(0);
  });
});

describe.each(["anthropic", "groq"] as const)("run() startAt retry and documents on %s (B12)", (provider) => {
  const { retry } = ROUTES[provider];

  it("startAt retry makes one attempt, on the stronger model, with one usage row", async () => {
    const t = setup(provider, [fakeOk(retry.model, GOOD_ECHO)]);
    const r = await run(t.deps, { ...INPUT, startAt: "retry" });
    expect(r).toEqual({ outcome: "ok", data: GOOD_ECHO, attempts: 1, modelUsed: retry.model, promptVersion: "_fixture@1" });
    expect(t.llm.requests).toHaveLength(1);
    expect(t.llm.requests[0]).toMatchObject({ model: retry.model, effort: retry.effort, serverFallback: retry.serverFallback });
    expect(t.usage.rows).toHaveLength(1);
    expect(t.usage.rows[0]).toMatchObject({ attempt: 1, modelRequested: retry.model, outcome: "ok" });
  });

  it("startAt retry never retries an invalid answer", async () => {
    const t = setup(provider, [fakeStop(retry.model, "complete", "end_turn", "not json")]);
    const r = await run(t.deps, { ...INPUT, startAt: "retry" });
    expect(r).toEqual({ outcome: "invalid", attempts: 1, promptVersion: "_fixture@1" });
    expect(t.llm.requests).toHaveLength(1);
    expect(t.usage.rows).toHaveLength(1);
  });

  it("passes documents through to every attempt, and leaves them out when there are none", async () => {
    const docs = [{ kind: "pdf" as const, base64: "JVBERi0x" }];
    const t = setup(provider, [fakeStop("m", "complete", "end_turn", "{"), fakeOk(retry.model, GOOD_ECHO)]);
    await run(t.deps, { ...INPUT, documents: docs });
    expect(t.llm.requests.map((r) => r.documents)).toEqual([docs, docs]);
    const u = setup(provider, [fakeOk(ROUTES[provider].first.model, GOOD_ECHO)]);
    await run(u.deps, INPUT);
    expect(u.llm.requests[0]).not.toHaveProperty("documents");
  });

  it("passes images through to every attempt, and leaves them out when there are none (B20 D4)", async () => {
    const images = [{ kind: "image" as const, mediaType: "image/webp" as const, base64: "UklGRg==" }];
    const t = setup(provider, [fakeStop("m", "complete", "end_turn", "{"), fakeOk(retry.model, GOOD_ECHO)]);
    await run(t.deps, { ...INPUT, images });
    expect(t.llm.requests.map((r) => r.images)).toEqual([images, images]);
    const u = setup(provider, [fakeOk(ROUTES[provider].first.model, GOOD_ECHO)]);
    await run(u.deps, { ...INPUT, images: [] });
    expect(u.llm.requests[0]).not.toHaveProperty("images");
  });
});
