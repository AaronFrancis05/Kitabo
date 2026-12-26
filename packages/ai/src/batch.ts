// submitBatch / collectBatch: one prompt through the Message Batches API at half price (ADR-0051 §4, V08, V229),
// beside run() and with the same cap check, prompt lookup, output check and ai_usage row. One attempt on the
// stronger model, no refusal fallback (a batch can't set it). One request per batch, so an answer can't be
// taken for another shop's. Throws CapReached and AiTransportError, as run() does.
import { judge, priceOf, recordUsage, resolvePrompt } from "./attempt.ts";
import { checkCaps, type UsageRow } from "./caps.ts";
import { AiTransportError } from "./errors.ts";
import { ZERO_USAGE, type LLMRequest, type LLMResponse } from "./llm.ts";
import { PROMPTS } from "./prompts.generated.ts";
import { BATCH_STEP } from "./providers.ts";
import type { AiDeps, RunInput } from "./run.ts";

export type BatchRead =
  | { state: "running" }
  | {
      state: "ended";
      /** From the batch's creation to its end. */
      tookMs: number;
      /** `missing`: the batch ended without a result for this request. */
      result: { type: "succeeded"; response: LLMResponse } | { type: "errored" | "canceled" | "expired" | "missing" };
    };

/** The batch half of the LLM port. Only Claude has it here. */
export interface BatchLLM {
  /** Creates a batch of one request and returns its id. Never retried by the adapter: a retry could create, and bill, a second one. */
  createBatch(customId: string, req: LLMRequest): Promise<string>;
  readBatch(batchId: string, customId: string, requestedModel: string): Promise<BatchRead>;
}

export type BatchDeps = Omit<AiDeps, "llm"> & { llm: BatchLLM };
export type BatchInput<T> = Pick<RunInput<T>, "purpose" | "promptId" | "schema" | "businessId" | "job" | "extractorVersion">;

const row = (input: BatchInput<unknown>, promptVersion: string): Omit<UsageRow, "outcome"> => ({
  businessId: input.businessId, sourceId: null, jobQueue: input.job?.queue ?? null, jobMsgId: input.job?.msgId ?? null,
  purpose: input.purpose, attempt: 1, modelRequested: BATCH_STEP.model, modelUsed: null, promptVersion, extractorVersion: input.extractorVersion,
  ...ZERO_USAGE, batch: true, stopReason: null, latencyMs: 0, costMicroUsd: 0n,
});

/**
 * Cap check → `claim` → create the batch. `claim` runs once the spend is allowed and before anything is sent:
 * it writes the caller's row, or returns false to stop there.
 */
export async function submitBatch<T>(deps: BatchDeps, input: BatchInput<T> & { user: string }, claim: () => Promise<boolean>): Promise<{ batchId: string } | null> {
  const prompt = resolvePrompt(deps.prompts ?? PROMPTS, input);
  await checkCaps({ store: deps.usage, caps: deps.caps, businessId: input.businessId, now: new Date(deps.now()), rand: deps.rand(), log: deps.log });
  if (!(await claim())) return null;
  try {
    return {
      batchId: await deps.llm.createBatch(input.purpose, {
        model: BATCH_STEP.model, system: prompt.system, user: input.user, schema: input.schema, maxTokens: prompt.maxTokens,
        effort: BATCH_STEP.effort, serverFallback: BATCH_STEP.serverFallback,
      }),
    };
  } catch (err) {
    await recordUsage(deps, { ...row(input, prompt.id), outcome: "error" });
    throw err;
  }
}

export type Collected<T> =
  | { outcome: "running" }
  | { outcome: "ok"; data: T }
  | { outcome: "invalid" | "refused" | "truncated" }
  /** The provider never ran it: nothing was billed. */
  | { outcome: "error"; reason: "errored" | "canceled" | "expired" | "missing" };

/** Looks once. When the batch has ended: prices it, writes the ai_usage row, then checks the answer. */
export async function collectBatch<T>(deps: BatchDeps, input: BatchInput<T>, batchId: string): Promise<Collected<T>> {
  const prompt = resolvePrompt(deps.prompts ?? PROMPTS, input);
  const read = await deps.llm.readBatch(batchId, input.purpose, BATCH_STEP.model);
  if (read.state === "running") return { outcome: "running" };
  const base = { ...row(input, prompt.id), latencyMs: Math.max(0, Math.round(read.tookMs)) };
  if (read.result.type !== "succeeded") {
    await recordUsage(deps, { ...base, outcome: "error" });
    return { outcome: "error", reason: read.result.type };
  }
  const { response } = read.result;
  const verdict = judge(response, input.schema);
  await recordUsage(deps, {
    ...base, ...priceOf(response.billed, new Date(deps.now()), deps.log, { batch: true }),
    modelUsed: response.modelUsed, stopReason: response.stopReason, outcome: verdict.outcome,
  });
  return verdict.outcome === "ok" ? { outcome: "ok", data: verdict.data as T } : { outcome: verdict.outcome };
}

/** Worth trying again later: no answer, a timeout, a conflict, a rate limit or a fault on their side. Any other 4xx fails the same way each time. */
export const isTransient = (err: unknown): boolean =>
  err instanceof AiTransportError && (err.status === null || err.status >= 500 || [408, 409, 429].includes(err.status));
