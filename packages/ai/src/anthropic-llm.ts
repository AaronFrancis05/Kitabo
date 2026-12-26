// Claude adapter (ADR-0009, aip §5.1–5.2). Uses messages.create with output_config.format from
// zodOutputFormat, not messages.parse: parse() throws on output that fails the schema and loses
// stop_reason and usage (V69), and a paid attempt must always be recorded. run() parses the text.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { MessageCreateParamsNonStreaming as BetaParams } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages/messages";
import type { BatchLLM, BatchRead } from "./batch.ts";
import type { Usage } from "./cost.ts";
import { AiTransportError } from "./errors.ts";
import { REQUEST_TIMEOUT_MS, SDK_MAX_RETRIES, type BilledPart, type LLM, type LLMRequest, type LLMResponse, type StopKind } from "./llm.ts";

export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/**
 * The user turn: a plain string, or PDF `document` blocks (V72), then `image` blocks (V94), then
 * the text, so every attachment comes before the words about it. No citations: they are
 * incompatible with output_config.format.
 */
function userContent(req: LLMRequest): MessageCreateParamsNonStreaming["messages"][number]["content"] {
  const docs = req.documents ?? [];
  const images = req.images ?? [];
  if (docs.length === 0 && images.length === 0) return req.user;
  return [
    ...docs.map((d) => ({ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: d.base64 } })),
    ...images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mediaType, data: i.base64 } })),
    { type: "text" as const, text: req.user },
  ];
}

/** The request body. No tools, sampling params, thinking or prefill (SEC-33, V10, V11). */
export function buildAnthropicRequest(req: LLMRequest): MessageCreateParamsNonStreaming {
  return {
    model: req.model,
    max_tokens: req.maxTokens,
    system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: userContent(req) }],
    output_config: { effort: req.effort, format: zodOutputFormat(req.schema.zod) },
  };
}

/** The Sonnet retry: the same body plus the server-side refusal fallback (aip §5.1 step 5). */
export function buildAnthropicFallbackRequest(req: LLMRequest): BetaParams {
  return { ...(buildAnthropicRequest(req) as BetaParams), betas: [FALLBACK_BETA], fallbacks: "default" };
}

interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  iterations?: ReadonlyArray<{ type: string; model?: string | null } & Record<string, unknown>> | null;
}

/** The subset of a Message (or BetaMessage) the mapper reads. */
export interface AnthropicMessageLike {
  model: string;
  stop_reason: string | null;
  content: ReadonlyArray<{ type: string; text?: string }>;
  usage: UsageLike;
}

const toUsage = (u: Record<string, unknown> | UsageLike): Usage => ({
  inputTokens: Number((u as Record<string, unknown>).input_tokens ?? 0),
  outputTokens: Number((u as Record<string, unknown>).output_tokens ?? 0),
  cacheReadInputTokens: Number((u as Record<string, unknown>).cache_read_input_tokens ?? 0),
  cacheCreationInputTokens: Number((u as Record<string, unknown>).cache_creation_input_tokens ?? 0),
});

const BILLED_ITERATIONS = new Set(["message", "fallback_message"]);

/** Bills each model that ran: per usage.iterations when present (V69), else the whole usage at `model`. */
export function billedParts(msg: AnthropicMessageLike, requested: string): BilledPart[] {
  const its = (msg.usage.iterations ?? []).filter((i) => BILLED_ITERATIONS.has(i.type));
  if (its.length > 0) return its.map((i) => ({ model: i.model ?? requested, usage: toUsage(i) }));
  return [{ model: msg.model || requested, usage: toUsage(msg.usage) }];
}

export function anthropicStopKind(stopReason: string | null): StopKind {
  switch (stopReason) {
    case "end_turn":
      return "complete";
    case "refusal":
      return "refusal";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "max_tokens";
    default:
      return "invalid"; // tool_use, pause_turn, stop_sequence, compaction, null or unknown: never ok
  }
}

export function mapAnthropicResponse(msg: AnthropicMessageLike, requested: string): LLMResponse {
  const stop = anthropicStopKind(msg.stop_reason);
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  return {
    stop,
    stopReason: msg.stop_reason,
    text: stop === "complete" ? text : null,
    modelUsed: msg.model || null,
    billed: billedParts(msg, requested),
  };
}

export function toTransportError(err: unknown): unknown {
  if (err instanceof Anthropic.APIError) {
    return new AiTransportError({ provider: "anthropic", status: typeof err.status === "number" ? err.status : null, errorClass: err.constructor.name });
  }
  return err;
}

export class AnthropicLLM implements LLM, BatchLLM {
  readonly provider = "anthropic" as const;
  readonly capabilities = { pdfInput: true, imageInput: true } as const;
  readonly #client: Anthropic;

  constructor({ apiKey, client }: { apiKey?: string; client?: Anthropic }) {
    this.#client = client ?? new Anthropic({ apiKey, maxRetries: SDK_MAX_RETRIES, timeout: REQUEST_TIMEOUT_MS });
  }

  async complete(req: LLMRequest): Promise<LLMResponse> {
    try {
      const msg = req.serverFallback
        ? await this.#client.beta.messages.create(buildAnthropicFallbackRequest(req))
        : await this.#client.messages.create(buildAnthropicRequest(req));
      return mapAnthropicResponse(msg as unknown as AnthropicMessageLike, req.model);
    } catch (err) {
      throw toTransportError(err);
    }
  }

  /** V229. `maxRetries: 0`: after a timeout the batch may exist, and a retry would pay for another. */
  async createBatch(customId: string, req: LLMRequest): Promise<string> {
    try {
      const batch = await this.#client.messages.batches.create({ requests: [{ custom_id: customId, params: buildAnthropicRequest(req) }] }, { maxRetries: 0 });
      return batch.id;
    } catch (err) {
      throw toTransportError(err);
    }
  }

  async readBatch(batchId: string, customId: string, requestedModel: string): Promise<BatchRead> {
    try {
      const batch = await this.#client.messages.batches.retrieve(batchId);
      if (batch.processing_status !== "ended") return { state: "running" };
      const tookMs = batch.ended_at === null ? 0 : Date.parse(batch.ended_at) - Date.parse(batch.created_at);
      for await (const { custom_id, result } of await this.#client.messages.batches.results(batchId)) {
        if (custom_id !== customId) continue; // results come in any order (V229)
        if (result.type !== "succeeded") return { state: "ended", tookMs, result: { type: result.type } };
        return { state: "ended", tookMs, result: { type: "succeeded", response: mapAnthropicResponse(result.message as unknown as AnthropicMessageLike, requestedModel) } };
      }
      return { state: "ended", tookMs, result: { type: "missing" } };
    } catch (err) {
      throw toTransportError(err);
    }
  }
}
