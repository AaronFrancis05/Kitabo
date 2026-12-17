// Groq adapter (ADR-0016). Strict json_schema structured output (V67); caching is automatic, so
// the system prompt simply goes first (V68). No logprobs, logit_bias or message names (400, V68).
// Stop mapping (D11, V70): "stop" → parse; "length" → truncated; everything else, including a
// signal we don't recognise, → invalid, never ok. groq-sdk has no refusal or content-filter
// signal (Q33), so a refusal surfaces as "invalid" here and goes to the retry, then review.
import Groq from "groq-sdk";
import type { ChatCompletionCreateParamsNonStreaming } from "groq-sdk/resources/chat/completions";
import { AiTransportError } from "./errors.ts";
import { REQUEST_TIMEOUT_MS, SDK_MAX_RETRIES, ZERO_USAGE, type LLM, type LLMRequest, type LLMResponse, type StopKind } from "./llm.ts";

export function buildGroqRequest(req: LLMRequest): ChatCompletionCreateParamsNonStreaming {
  return {
    model: req.model,
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
    response_format: { type: "json_schema", json_schema: { name: req.schema.name, strict: true, schema: req.schema.jsonSchema } },
    max_completion_tokens: req.maxTokens,
    reasoning_effort: req.effort,
    include_reasoning: false,
  };
}

export function groqStopKind(finishReason: string | null | undefined): StopKind {
  if (finishReason === "stop") return "complete";
  if (finishReason === "length") return "max_tokens";
  return "invalid";
}

/** The subset of a ChatCompletion the mapper reads. */
export interface GroqCompletionLike {
  model: string;
  choices: ReadonlyArray<{ finish_reason: string | null; message: { content: string | null } }>;
  usage?: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens: number } | null } | null;
}

export function mapGroqResponse(c: GroqCompletionLike, requested: string): LLMResponse {
  const choice = c.choices[0];
  const stop = groqStopKind(choice?.finish_reason);
  const prompt = c.usage?.prompt_tokens ?? 0;
  const cached = Math.min(c.usage?.prompt_tokens_details?.cached_tokens ?? 0, prompt);
  return {
    stop,
    stopReason: choice?.finish_reason ?? null,
    text: stop === "complete" ? (choice?.message.content ?? null) : null,
    modelUsed: c.model || null,
    billed: [{
      model: c.model || requested,
      // prompt_tokens includes the cached ones (V70); ai_usage keeps uncached and cached apart.
      usage: { inputTokens: prompt - cached, outputTokens: c.usage?.completion_tokens ?? 0, cacheReadInputTokens: cached, cacheCreationInputTokens: 0 },
    }],
  };
}

/** A 400 that says the output didn't match the schema is an invalid attempt, not a transport error (D11). */
export function isSchemaRejection(err: unknown): boolean {
  if (!(err instanceof Groq.BadRequestError)) return false;
  const body = err.error as { code?: unknown; error?: { code?: unknown } } | undefined;
  const code = body?.code ?? body?.error?.code;
  return code === "json_validate_failed" || /does not match the expected schema|failed to validate json/i.test(err.message);
}

export function groqErrorToResponse(err: unknown, requested: string): LLMResponse {
  if (isSchemaRejection(err)) {
    // Token counts aren't returned on an error; the row records 0 (under-count noted in Q33).
    return { stop: "invalid", stopReason: "json_validate_failed", text: null, modelUsed: null, billed: [{ model: requested, usage: ZERO_USAGE }] };
  }
  if (err instanceof Groq.APIError) {
    throw new AiTransportError({ provider: "groq", status: typeof err.status === "number" ? err.status : null, errorClass: err.constructor.name });
  }
  throw err;
}

export class GroqLLM implements LLM {
  readonly provider = "groq" as const;
  readonly capabilities = { pdfInput: false, imageInput: false } as const;
  readonly #client: Groq;

  constructor({ apiKey, client }: { apiKey?: string; client?: Groq }) {
    this.#client = client ?? new Groq({ apiKey, maxRetries: SDK_MAX_RETRIES, timeout: REQUEST_TIMEOUT_MS });
  }

  async complete(req: LLMRequest): Promise<LLMResponse> {
    // A programming error, not a transport one: callers check capabilities.pdfInput first (V67).
    if (req.documents?.length) throw new Error("GroqLLM: this provider cannot read PDF documents");
    // The same for images: callers check capabilities.imageInput first (B20 D4).
    if (req.images?.length) throw new Error("GroqLLM: this provider cannot read images");
    try {
      const c = await this.#client.chat.completions.create(buildGroqRequest(req));
      return mapGroqResponse(c as unknown as GroqCompletionLike, req.model);
    } catch (err) {
      return groqErrorToResponse(err, req.model);
    }
  }
}
