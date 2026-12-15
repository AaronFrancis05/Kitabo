// The LLM port (ADR-0002, D4). Each adapter maps its provider's response to this one shape.
// LLMRequest has no `tools`, `temperature`, `top_p`, `top_k`, `thinking` or prefill field, so
// a caller can't send them: SEC-33 ("the model gets no tools") is enforced by the type.
import type { Usage } from "./cost.ts";
import type { OutputSchema } from "./output-schema.ts";

export type Provider = "anthropic" | "groq";
export type Effort = "low" | "medium";

export interface LLMRequest {
  model: string;
  /** The compiled system prompt; cached (Claude: cache_control breakpoint; Groq: automatic). */
  system: string;
  /** The user turn: caller content, document text already wrapped by wrapDocument(). */
  user: string;
  schema: OutputSchema<unknown>;
  maxTokens: number;
  effort: Effort;
  /** Claude retry only: the server-side refusal fallback (aip §5.1 step 5, V11). */
  serverFallback: boolean;
}

/**
 * How the attempt ended, before our own Zod check:
 * - complete: the model finished; `text` should hold the JSON object;
 * - refusal: the provider declined (goes to review, never retried, ADR-0009);
 * - max_tokens: cut off (the caller splits the chunk);
 * - invalid: anything else, including a schema rejection by the provider and any signal we don't recognise.
 */
export type StopKind = "complete" | "refusal" | "max_tokens" | "invalid";

export interface BilledPart {
  model: string;
  usage: Usage;
}

export interface LLMResponse {
  stop: StopKind;
  /** The provider's raw stop signal, for ai_usage.stop_reason. */
  stopReason: string | null;
  text: string | null;
  modelUsed: string | null;
  /** One part per model that ran and billed (a Claude server-side fallback bills two). */
  billed: BilledPart[];
}

export interface LLM {
  readonly provider: Provider;
  complete(req: LLMRequest): Promise<LLMResponse>;
}

export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };

/** Per-request timeout; the SDKs retry twice on their own (V13), inside the job's 120 s visibility (aip §5.2). */
export const REQUEST_TIMEOUT_MS = 60_000;
export const SDK_MAX_RETRIES = 2;
