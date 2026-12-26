// Test double for the LLM port: plays a script of responses or errors and records every request.
import type { BatchLLM, BatchRead } from "./batch.ts";
import type { Usage } from "./cost.ts";
import type { LLM, LLMCapabilities, LLMRequest, LLMResponse, Provider } from "./llm.ts";

export type FakeStep = LLMResponse | { throws: unknown };

export class FakeLLM implements LLM {
  readonly provider: Provider;
  readonly capabilities: LLMCapabilities;
  readonly requests: LLMRequest[] = [];
  readonly #script: FakeStep[];

  constructor(script: FakeStep[], provider: Provider = "anthropic") {
    this.#script = [...script];
    this.provider = provider;
    this.capabilities = { pdfInput: provider === "anthropic", imageInput: provider === "anthropic" }; // as the real adapters
  }

  async complete(req: LLMRequest): Promise<LLMResponse> {
    this.requests.push(req);
    const step = this.#script.shift();
    if (!step) throw new Error("FakeLLM: no scripted response left");
    if ("throws" in step) throw step.throws;
    return step;
  }
}

/** Test double for batches: ids `batch_a`, `batch_b`…; `reads` plays back one read (or an error) at a time. */
export class FakeBatchLLM implements BatchLLM {
  readonly created: { customId: string; req: LLMRequest }[] = [];
  readonly readIds: string[] = [];
  /** Thrown by the next createBatch calls, first one first; `null` lets a call through. */
  createErrors: unknown[] = [];
  readonly reads: (BatchRead | { throws: unknown })[];

  constructor(reads: (BatchRead | { throws: unknown })[] = []) {
    this.reads = [...reads];
  }
  async createBatch(customId: string, req: LLMRequest): Promise<string> {
    const err = this.createErrors.shift() ?? null;
    if (err !== null) throw err;
    this.created.push({ customId, req });
    return `batch_${String.fromCharCode(96 + this.created.length)}`;
  }
  async readBatch(batchId: string): Promise<BatchRead> {
    this.readIds.push(batchId);
    const step = this.reads.shift();
    if (!step) throw new Error("FakeBatchLLM: no scripted read left");
    if ("throws" in step) throw step.throws;
    return step;
  }
}

/** A complete response whose text is `json` serialised, billed at `model`. */
export function fakeOk(model: string, json: unknown, usage: Partial<Usage> = {}): LLMResponse {
  return {
    stop: "complete",
    stopReason: "end_turn",
    text: JSON.stringify(json),
    modelUsed: model,
    billed: [{ model, usage: { inputTokens: 1000, outputTokens: 100, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, ...usage } }],
  };
}

export function fakeStop(model: string, stop: LLMResponse["stop"], stopReason: string, text: string | null = null): LLMResponse {
  return {
    stop,
    stopReason,
    text,
    modelUsed: model,
    billed: [{ model, usage: { inputTokens: 1000, outputTokens: 50, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } }],
  };
}
