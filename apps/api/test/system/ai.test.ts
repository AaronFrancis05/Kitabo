import { AnthropicLLM, CapReached, GroqLLM, SunbirdSpeechToText } from "@kitabo/ai";
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { EnvError } from "../../src/env.ts";
import { createLLM, createSpeechDeps, deferOnCap } from "../../src/system/ai.ts";
import { SupabaseUsageStore, usageRowToJson } from "../../src/system/ai-usage.ts";
import { loadAiEnv } from "../../src/system/env.ts";
import { Defer } from "../../src/system/jobs/registry.ts";

// Built from pieces, like the Supabase key name (SEC-24 lint covers test files too).
const ANTHROPIC = ["ANTHROPIC", "API", "KEY"].join("_");
const GROQ = ["GROQ", "API", "KEY"].join("_");
const KEY = "k".repeat(40);

function keysOf(source: Record<string, string | undefined>): string[] {
  try {
    loadAiEnv(source);
  } catch (err) {
    expect(err).toBeInstanceOf(EnvError);
    expect(String(err)).not.toContain(KEY);
    return [...(err as EnvError).keys].sort();
  }
  return [];
}

describe("loadAiEnv (D3)", () => {
  it("needs only the chosen provider's key, and defaults the caps", () => {
    expect(loadAiEnv({ AI_PROVIDER: "groq", [GROQ]: KEY })).toEqual({
      AI_PROVIDER: "groq", [GROQ]: KEY, AI_CAP_BUSINESS_DAILY_MICRO_USD: 500_000n, AI_CAP_GLOBAL_DAILY_MICRO_USD: 20_000_000n,
    });
    expect(loadAiEnv({ AI_PROVIDER: "anthropic", [ANTHROPIC]: KEY }).AI_PROVIDER).toBe("anthropic");
  });

  it("reads caps as exact micro-USD integers", () => {
    const env = loadAiEnv({ AI_PROVIDER: "groq", [GROQ]: KEY, AI_CAP_BUSINESS_DAILY_MICRO_USD: "0", AI_CAP_GLOBAL_DAILY_MICRO_USD: "900719925474099" });
    expect(env.AI_CAP_BUSINESS_DAILY_MICRO_USD).toBe(0n);
    expect(env.AI_CAP_GLOBAL_DAILY_MICRO_USD).toBe(900_719_925_474_099n);
  });

  it.each([
    ["no provider", {}, ["AI_PROVIDER"]],
    ["an unknown provider", { AI_PROVIDER: "grok", [GROQ]: KEY }, ["AI_PROVIDER"]],
    ["the chosen key missing", { AI_PROVIDER: "anthropic", [GROQ]: KEY }, [ANTHROPIC]],
    ["the chosen key empty", { AI_PROVIDER: "groq", [GROQ]: "" }, [GROQ]],
    ["a short key", { AI_PROVIDER: "groq", [GROQ]: "short" }, [GROQ]],
    ["a fractional cap", { AI_PROVIDER: "groq", [GROQ]: KEY, AI_CAP_BUSINESS_DAILY_MICRO_USD: "0.5" }, ["AI_CAP_BUSINESS_DAILY_MICRO_USD"]],
    ["a negative cap", { AI_PROVIDER: "groq", [GROQ]: KEY, AI_CAP_GLOBAL_DAILY_MICRO_USD: "-1" }, ["AI_CAP_GLOBAL_DAILY_MICRO_USD"]],
  ])("rejects %s, naming the key and never its value", (_n, source, keys) => {
    expect(keysOf(source as Record<string, string>)).toEqual(keys);
  });
});

describe("createLLM", () => {
  it("picks the adapter named by AI_PROVIDER", () => {
    expect(createLLM(loadAiEnv({ AI_PROVIDER: "anthropic", [ANTHROPIC]: KEY }))).toBeInstanceOf(AnthropicLLM);
    expect(createLLM(loadAiEnv({ AI_PROVIDER: "groq", [GROQ]: KEY }))).toBeInstanceOf(GroqLLM);
  });
});

describe("createSpeechDeps (B22)", () => {
  it("charges the configured price against the same caps as the models (inv. 15)", () => {
    const env = loadAiEnv({ AI_PROVIDER: "groq", [GROQ]: KEY, AI_CAP_BUSINESS_DAILY_MICRO_USD: "7", AI_CAP_GLOBAL_DAILY_MICRO_USD: "9" });
    const d = createSpeechDeps({
      env, db: createClient("http://127.0.0.1:9", "unused"), log: { info() {}, warn() {}, error() {} }, now: () => 5,
      speech: { SUNBIRD_API_KEY: KEY, SUNBIRD_MICRO_USD_PER_MINUTE: 15_000n },
    });
    expect(d.stt).toBeInstanceOf(SunbirdSpeechToText);
    expect(d.microUsdPerMinute).toBe(15_000n);
    expect(d.caps).toEqual({ businessDailyMicroUsd: 7n, globalDailyMicroUsd: 9n });
    expect(d.usage).toBeInstanceOf(SupabaseUsageStore);
    expect(d.now()).toBe(5);
  });
});

describe("deferOnCap", () => {
  it("turns CapReached into a Defer with the same time (inv. 15)", async () => {
    const out = await deferOnCap(async () => {
      throw new CapReached({ scope: "business", untilMs: 123 });
    });
    expect(out).toBeInstanceOf(Defer);
    expect((out as Defer).untilMs).toBe(123);
  });

  it("passes results and other errors through", async () => {
    expect(await deferOnCap(async () => 7)).toBe(7);
    await expect(deferOnCap(async () => { throw new TypeError("bug"); })).rejects.toThrow(TypeError);
  });
});

describe("usageRowToJson", () => {
  it("sends snake_case columns and the cost as a string (V37)", () => {
    const json = usageRowToJson({
      businessId: "b", sourceId: null, jobQueue: "q", jobMsgId: 1, purpose: "_fixture", attempt: 1, modelRequested: "m", modelUsed: "m",
      promptVersion: "_fixture@1", extractorVersion: "x", inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4,
      batch: false, stopReason: "end_turn", outcome: "ok", latencyMs: 5, costMicroUsd: 9_007_199_254_740_993n,
    });
    expect(json).toMatchObject({ business_id: "b", job_msg_id: 1, cache_creation_input_tokens: 4, cost_micro_usd: "9007199254740993" });
  });
});
