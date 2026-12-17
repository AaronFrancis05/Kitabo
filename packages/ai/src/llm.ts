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
  /**
   * Untrusted documents sent before the user turn (scanned statement pages, aip §4.2 step 3).
   * Only an adapter whose `capabilities.pdfInput` is true accepts them; others throw.
   */
  documents?: readonly LLMDocument[];
  /**
   * Untrusted images sent before the user turn, after any documents (receipt photos, B14).
   * Only an adapter whose `capabilities.imageInput` is true accepts them; others throw.
   */
  images?: readonly LLMImage[];
}

/** A PDF, base64 without newlines (V72), already cut to the pages to read. */
export interface LLMDocument {
  kind: "pdf";
  base64: string;
}

/**
 * The image types we send: the ones our sniffer recognises (B20 step 3) that Claude also accepts
 * (V94: jpeg, png, gif, webp). GIF is left out: WhatsApp photos are never GIFs.
 */
export const LLM_IMAGE_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type LLMImageMediaType = (typeof LLM_IMAGE_MEDIA_TYPES)[number];

/** One image, base64 without newlines, already sized for the model by the caller (ADR-0011, V94 limits). */
export interface LLMImage {
  kind: "image";
  mediaType: LLMImageMediaType;
  base64: string;
}

export interface LLMCapabilities {
  /** Accepts `documents` (Claude: a `document` block, V72). Groq can't read PDFs (V67). */
  pdfInput: boolean;
  /** Accepts `images` (Claude: an `image` block, V94). The Groq models we use are text-only (ADR-0016). */
  imageInput: boolean;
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
  readonly capabilities: LLMCapabilities;
  complete(req: LLMRequest): Promise<LLMResponse>;
}

export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };

/** Per-request timeout; the SDKs retry twice on their own (V13), inside the job's 120 s visibility (aip §5.2). */
export const REQUEST_TIMEOUT_MS = 60_000;
export const SDK_MAX_RETRIES = 2;
