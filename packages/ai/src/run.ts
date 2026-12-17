// ai.run(): the one way any code reaches a model (aip §5.1, ADR-0009, ADR-0016).
// Cap check before every call → first model → refusal/truncated end it → invalid output gets one
// retry on the stronger model → one ai_usage row per attempt, written before any return or throw.
// It throws only CapReached (handler → Defer) and AiTransportError (job backs off), plus
// programming errors (unknown prompt, schema mismatch). Logs never carry prompt or output text.
import { checkCaps, type AiLogger, type Caps, type UsageRow, type UsageStore } from "./caps.ts";
import { costMicroUsd } from "./cost.ts";
import type { LLM, LLMDocument, LLMImage, LLMResponse } from "./llm.ts";
import type { OutputSchema } from "./output-schema.ts";
import { PROMPTS } from "./prompts.generated.ts";
import type { CompiledPrompt } from "./prompts.ts";
import { ROUTES, type ModelStep } from "./providers.ts";

export interface AiDeps {
  llm: LLM;
  usage: UsageStore;
  caps: Caps;
  log: AiLogger;
  /** Injected clock, ms since the epoch (invariant 4). */
  now: () => number;
  /** In [0, 1): jitter for the deferral time. */
  rand: () => number;
  /** Defaults to the compiled prompts; tests may pass their own. */
  prompts?: Readonly<Record<string, CompiledPrompt>>;
}

export interface RunInput<T> {
  purpose: string;
  /** `<purpose>@<N>`. */
  promptId: string;
  schema: OutputSchema<T>;
  /** The user turn. Document text must already be wrapped by wrapDocument(). */
  user: string;
  /** From the job payload that trusted SQL wrote (SEC-26), never from the model. */
  businessId: string;
  sourceId?: string | null;
  job?: { queue: string; msgId: number } | null;
  extractorVersion: string;
  /**
   * "retry": one attempt only, straight on the stronger model, for the aip §8 page re-run after a
   * failed reconciliation. Default "first": the normal first model, then one retry if invalid.
   */
  startAt?: "first" | "retry";
  /** Untrusted PDFs sent before the user turn; only for an LLM with capabilities.pdfInput. */
  documents?: readonly LLMDocument[];
  /** Untrusted images sent after any documents; only for an LLM with capabilities.imageInput. */
  images?: readonly LLMImage[];
}

export type Outcome = UsageRow["outcome"];

export type RunResult<T> =
  | { outcome: "ok"; data: T; attempts: 1 | 2; modelUsed: string | null; promptVersion: string }
  | { outcome: "invalid" | "refused" | "truncated"; attempts: 1 | 2; promptVersion: string };

export class PromptMismatch extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "PromptMismatch";
  }
}

function resolvePrompt(prompts: Readonly<Record<string, CompiledPrompt>>, input: RunInput<unknown>): CompiledPrompt {
  const p = prompts[input.promptId];
  if (!p) throw new PromptMismatch(`unknown prompt ${input.promptId}`);
  if (p.purpose !== input.purpose) throw new PromptMismatch(`prompt ${p.id} is for ${p.purpose}, not ${input.purpose}`);
  if (p.schema !== input.schema.id) throw new PromptMismatch(`prompt ${p.id} expects schema ${p.schema}, got ${input.schema.id}`);
  return p;
}

/** Our own check on every byte returned: JSON, then the Zod schema with its bounds (V12). */
function judge<T>(resp: LLMResponse, schema: OutputSchema<T>): { outcome: Exclude<Outcome, "error">; data?: T } {
  if (resp.stop === "refusal") return { outcome: "refused" };
  if (resp.stop === "max_tokens") return { outcome: "truncated" };
  if (resp.stop !== "complete" || resp.text === null) return { outcome: "invalid" };
  let json: unknown;
  try {
    json = JSON.parse(resp.text);
  } catch {
    return { outcome: "invalid" };
  }
  const parsed = schema.zod.safeParse(json);
  return parsed.success ? { outcome: "ok", data: parsed.data } : { outcome: "invalid" };
}

export async function run<T>(deps: AiDeps, input: RunInput<T>): Promise<RunResult<T>> {
  const prompt = resolvePrompt(deps.prompts ?? PROMPTS, input as RunInput<unknown>);
  const route = ROUTES[deps.llm.provider];
  const base = {
    businessId: input.businessId,
    sourceId: input.sourceId ?? null,
    jobQueue: input.job?.queue ?? null,
    jobMsgId: input.job?.msgId ?? null,
    purpose: input.purpose,
    promptVersion: prompt.id,
    extractorVersion: input.extractorVersion,
    batch: false,
  };

  const record = async (row: UsageRow) => {
    deps.log.info("ai_attempt", {
      purpose: row.purpose, attempt: row.attempt, model_requested: row.modelRequested, model_used: row.modelUsed,
      outcome: row.outcome, stop_reason: row.stopReason, input_tokens: row.inputTokens, output_tokens: row.outputTokens,
      cache_read_input_tokens: row.cacheReadInputTokens, cache_creation_input_tokens: row.cacheCreationInputTokens,
      cost_micro_usd: row.costMicroUsd.toString(), latency_ms: row.latencyMs,
    });
    try {
      await deps.usage.record(row);
    } catch {
      // Keep the paid-for answer; the Console spend limit backstops the missing row (plan failure modes).
      deps.log.error("ai_usage_write_failed", { purpose: row.purpose, attempt: row.attempt });
    }
  };

  const attempt = async (step: ModelStep, n: 1 | 2) => {
    await checkCaps({ store: deps.usage, caps: deps.caps, businessId: input.businessId, now: new Date(deps.now()), rand: deps.rand(), log: deps.log });
    const started = deps.now();
    let resp: LLMResponse;
    try {
      resp = await deps.llm.complete({
        model: step.model, system: prompt.system, user: input.user, schema: input.schema as OutputSchema<unknown>,
        maxTokens: prompt.maxTokens, effort: step.effort, serverFallback: step.serverFallback,
        ...(input.documents?.length ? { documents: input.documents } : {}),
        ...(input.images?.length ? { images: input.images } : {}),
      });
    } catch (err) {
      await record({
        ...base, attempt: n, modelRequested: step.model, modelUsed: null, inputTokens: 0, outputTokens: 0,
        cacheReadInputTokens: 0, cacheCreationInputTokens: 0, stopReason: null, outcome: "error",
        latencyMs: Math.max(0, deps.now() - started), costMicroUsd: 0n,
      });
      throw err;
    }
    const verdict = judge(resp, input.schema);
    const at = new Date(deps.now());
    let cost = 0n;
    const tokens = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 };
    for (const part of resp.billed) {
      const c = costMicroUsd(part.model, part.usage, at);
      if (!c.priceKnown) deps.log.warn("ai_price_unknown", { model: part.model });
      cost += c.costMicroUsd;
      tokens.inputTokens += part.usage.inputTokens;
      tokens.outputTokens += part.usage.outputTokens;
      tokens.cacheReadInputTokens += part.usage.cacheReadInputTokens;
      tokens.cacheCreationInputTokens += part.usage.cacheCreationInputTokens;
    }
    await record({
      ...base, ...tokens, attempt: n, modelRequested: step.model, modelUsed: resp.modelUsed, stopReason: resp.stopReason,
      outcome: verdict.outcome, latencyMs: Math.max(0, at.getTime() - started), costMicroUsd: cost,
    });
    return { verdict, modelUsed: resp.modelUsed };
  };

  if (input.startAt === "retry") {
    const only = await attempt(route.retry, 1);
    if (only.verdict.outcome === "ok") {
      return { outcome: "ok", data: only.verdict.data as T, attempts: 1, modelUsed: only.modelUsed, promptVersion: prompt.id };
    }
    return { outcome: only.verdict.outcome, attempts: 1, promptVersion: prompt.id };
  }

  const first = await attempt(route.first, 1);
  if (first.verdict.outcome === "ok") {
    return { outcome: "ok", data: first.verdict.data as T, attempts: 1, modelUsed: first.modelUsed, promptVersion: prompt.id };
  }
  if (first.verdict.outcome !== "invalid") return { outcome: first.verdict.outcome, attempts: 1, promptVersion: prompt.id };

  const second = await attempt(route.retry, 2);
  if (second.verdict.outcome === "ok") {
    return { outcome: "ok", data: second.verdict.data as T, attempts: 2, modelUsed: second.modelUsed, promptVersion: prompt.id };
  }
  return { outcome: second.verdict.outcome, attempts: 2, promptVersion: prompt.id };
}
