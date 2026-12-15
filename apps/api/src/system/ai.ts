// Wires packages/ai for the system paths (B08 step 8, ADR-0016): the provider picked by
// AI_PROVIDER, ai_usage as the store, the caps from env, and the injected clock.
import { AnthropicLLM, CapReached, GroqLLM, run, type AiLogger, type LLM, type RunInput, type RunResult } from "@kitabo/ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseUsageStore } from "./ai-usage.ts";
import type { AiEnv } from "./env.ts";
import { Defer } from "./jobs/registry.ts";

export type AiRunner = <T>(input: RunInput<T>) => Promise<RunResult<T>>;

export function createLLM(env: AiEnv): LLM {
  return env.AI_PROVIDER === "anthropic" ? new AnthropicLLM({ apiKey: env.ANTHROPIC_API_KEY }) : new GroqLLM({ apiKey: env.GROQ_API_KEY });
}

export function createAiRunner(deps: { env: AiEnv; db: SupabaseClient; log: AiLogger; now: () => number; llm?: LLM; rand?: () => number }): AiRunner {
  const llm = deps.llm ?? createLLM(deps.env);
  const usage = new SupabaseUsageStore(deps.db);
  const caps = { businessDailyMicroUsd: deps.env.AI_CAP_BUSINESS_DAILY_MICRO_USD, globalDailyMicroUsd: deps.env.AI_CAP_GLOBAL_DAILY_MICRO_USD };
  const rand = deps.rand ?? Math.random;
  return (input) => run({ llm, usage, caps, log: deps.log, now: deps.now, rand }, input);
}

/**
 * For job handlers: runs `fn` and turns CapReached into B07's Defer, so the job waits until
 * 00:00 Kampala and is never dropped (ADR-0013 §3, invariant 15). Anything else propagates.
 */
export async function deferOnCap<T>(fn: () => Promise<T>): Promise<T | Defer> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof CapReached) return new Defer({ untilMs: err.untilMs });
    throw err;
  }
}
