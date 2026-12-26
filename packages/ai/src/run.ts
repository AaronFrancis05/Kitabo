// ai.run(): the one way any code reaches a model (aip §5.1, ADR-0009, ADR-0016).
// Cap check before every call → first model → refusal/truncated end it → invalid output gets one
// retry on the stronger model → one ai_usage row per attempt, written before any return or throw.
// It throws only CapReached (handler → Defer) and AiTransportError (job backs off), plus
// programming errors (unknown prompt, schema mismatch). Logs never carry prompt or output text.
import { judge, priceOf, recordUsage, resolvePrompt } from "./attempt.ts";
import { checkCaps, type AiLogger, type Caps, type UsageRow, type UsageStore } from "./caps.ts";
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

export { PromptMismatch } from "./attempt.ts";

export async function run<T>(deps: AiDeps, input: RunInput<T>): Promise<RunResult<T>> {
  const prompt = resolvePrompt(deps.prompts ?? PROMPTS, input);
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

  const record = (row: UsageRow) => recordUsage(deps, row);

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
    const priced = priceOf(resp.billed, at, deps.log, { batch: false });
    await record({
      ...base, ...priced, attempt: n, modelRequested: step.model, modelUsed: resp.modelUsed, stopReason: resp.stopReason,
      outcome: verdict.outcome, latencyMs: Math.max(0, at.getTime() - started),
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
