// What one model attempt shares, live (run.ts) or by batch (batch.ts): the prompt lookup, our own check of
// every byte returned, the price, and the ai_usage row. Internal: index.ts doesn't export it.
import type { AiLogger, UsageRow, UsageStore } from "./caps.ts";
import { costMicroUsd, type Usage } from "./cost.ts";
import type { BilledPart, LLMResponse } from "./llm.ts";
import type { OutputSchema } from "./output-schema.ts";
import type { CompiledPrompt } from "./prompts.ts";

export class PromptMismatch extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "PromptMismatch";
  }
}

export function resolvePrompt(
  prompts: Readonly<Record<string, CompiledPrompt>>,
  input: { purpose: string; promptId: string; schema: { id: string } },
): CompiledPrompt {
  const p = prompts[input.promptId];
  if (!p) throw new PromptMismatch(`unknown prompt ${input.promptId}`);
  if (p.purpose !== input.purpose) throw new PromptMismatch(`prompt ${p.id} is for ${p.purpose}, not ${input.purpose}`);
  if (p.schema !== input.schema.id) throw new PromptMismatch(`prompt ${p.id} expects schema ${p.schema}, got ${input.schema.id}`);
  return p;
}

/** Our own check on every byte returned: JSON, then the Zod schema with its bounds (V12). */
export function judge<T>(resp: LLMResponse, schema: OutputSchema<T>): { outcome: Exclude<UsageRow["outcome"], "error">; data?: T } {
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

/** Every model that billed in one attempt, added up. */
export function priceOf(billed: readonly BilledPart[], at: Date, log: AiLogger, opts: { batch: boolean }): Usage & { costMicroUsd: bigint } {
  const sum = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costMicroUsd: 0n };
  for (const part of billed) {
    const c = costMicroUsd(part.model, part.usage, at, undefined, opts);
    if (!c.priceKnown) log.warn("ai_price_unknown", { model: part.model });
    sum.costMicroUsd += c.costMicroUsd;
    sum.inputTokens += part.usage.inputTokens;
    sum.outputTokens += part.usage.outputTokens;
    sum.cacheReadInputTokens += part.usage.cacheReadInputTokens;
    sum.cacheCreationInputTokens += part.usage.cacheCreationInputTokens;
  }
  return sum;
}

/** One log line and one ai_usage row. A failed write keeps the paid-for answer; the Console spend limit backstops the missing row. */
export async function recordUsage(deps: { usage: UsageStore; log: AiLogger }, row: UsageRow): Promise<void> {
  deps.log.info("ai_attempt", {
    purpose: row.purpose, attempt: row.attempt, model_requested: row.modelRequested, model_used: row.modelUsed,
    outcome: row.outcome, stop_reason: row.stopReason, input_tokens: row.inputTokens, output_tokens: row.outputTokens,
    cache_read_input_tokens: row.cacheReadInputTokens, cache_creation_input_tokens: row.cacheCreationInputTokens,
    cost_micro_usd: row.costMicroUsd.toString(), latency_ms: row.latencyMs, ...(row.batch ? { batch: true } : {}),
  });
  try {
    await deps.usage.record(row);
  } catch {
    deps.log.error("ai_usage_write_failed", { purpose: row.purpose, attempt: row.attempt });
  }
}
