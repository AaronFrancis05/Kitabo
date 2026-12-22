// Wires packages/ai for the system paths (B08 step 8, ADR-0016): the provider picked by
// AI_PROVIDER, ai_usage as the store, the caps from env, and the injected clock.
import { AnthropicLLM, CapReached, GroqLLM, run, SunbirdSpeechToText, type AiDeps, type AiLogger, type LLM, type RunInput, type RunResult, type SpeechDeps } from "@kitabo/ai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseUsageStore } from "./ai-usage.ts";
import type { AiEnv, SpeechEnv } from "./env.ts";
import { Defer } from "./jobs/registry.ts";

export type AiRunner = <T>(input: RunInput<T>) => Promise<RunResult<T>>;

export function createLLM(env: AiEnv): LLM {
  return env.AI_PROVIDER === "anthropic" ? new AnthropicLLM({ apiKey: env.ANTHROPIC_API_KEY }) : new GroqLLM({ apiKey: env.GROQ_API_KEY });
}

export interface AiWiring { env: AiEnv; db: SupabaseClient; log: AiLogger; now: () => number; llm?: LLM; rand?: () => number }

/** The packages/ai deps: provider, ai_usage store, caps from env, clock (B20: books.extract takes these). */
export function createAiDeps(deps: AiWiring): AiDeps {
  return {
    llm: deps.llm ?? createLLM(deps.env),
    usage: new SupabaseUsageStore(deps.db),
    caps: { businessDailyMicroUsd: deps.env.AI_CAP_BUSINESS_DAILY_MICRO_USD, globalDailyMicroUsd: deps.env.AI_CAP_GLOBAL_DAILY_MICRO_USD },
    log: deps.log,
    now: deps.now,
    rand: deps.rand ?? Math.random,
  };
}

/** Speech-to-text over the same ai_usage store and caps as the models, so both count together (B22 D8, invariant 15). */
export function createSpeechDeps(deps: AiWiring & { speech: SpeechEnv }): SpeechDeps {
  const { usage, caps, log, now, rand } = createAiDeps(deps);
  return {
    stt: new SunbirdSpeechToText({ apiKey: deps.speech.SUNBIRD_API_KEY }),
    microUsdPerMinute: deps.speech.SUNBIRD_MICRO_USD_PER_MINUTE,
    usage, caps, log, now, rand,
  };
}

export function createAiRunner(deps: AiWiring): AiRunner {
  const ai = createAiDeps(deps);
  return (input) => run(ai, input);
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
