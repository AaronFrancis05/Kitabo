// Per-provider model routing (ADR-0009, ADR-0016): a cheap first model, then one retry on a
// stronger model for invalid output only. Effort per aip §5.2 (tune in B17).
import type { Effort, Provider } from "./llm.ts";

export interface ModelStep {
  model: string;
  effort: Effort;
  serverFallback: boolean;
}

export const ROUTES: Readonly<Record<Provider, { first: ModelStep; retry: ModelStep }>> = {
  anthropic: {
    first: { model: "claude-haiku-5-5", effort: "low", serverFallback: false }, // Haiku has no server-side fallback (V10)
    retry: { model: "claude-sonnet-5-5", effort: "medium", serverFallback: true },
  },
  groq: {
    first: { model: "openai/gpt-oss-20b", effort: "low", serverFallback: false },
    retry: { model: "openai/gpt-oss-120b", effort: "medium", serverFallback: false },
  },
};

/** What a batch runs on (ADR-0051 §4): one attempt on Claude's stronger model. A batch can't set the refusal fallback (V229). */
export const BATCH_STEP: ModelStep = { ...ROUTES.anthropic.retry, serverFallback: false };
