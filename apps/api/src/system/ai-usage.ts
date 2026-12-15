// UsageStore over ai_usage (B08 D2, D4): the system client calls the service_role-only wrappers
// public.ai_usage_record and public.ai_spend_today. Sums come back as text (V53); cost goes in
// as a string so JSON never rounds it (V37).
import type { SpentToday, UsageRow, UsageStore } from "@kitabo/ai";
import type { SupabaseClient } from "@supabase/supabase-js";

export class AiUsageError extends Error {
  constructor(op: string, code: string | null) {
    super(`${op} failed${code ? ` (${code})` : ""}`);
    this.name = "AiUsageError";
  }
}

export function usageRowToJson(row: UsageRow): Record<string, unknown> {
  return {
    business_id: row.businessId,
    source_id: row.sourceId,
    job_queue: row.jobQueue,
    job_msg_id: row.jobMsgId,
    purpose: row.purpose,
    attempt: row.attempt,
    model_requested: row.modelRequested,
    model_used: row.modelUsed,
    prompt_version: row.promptVersion,
    extractor_version: row.extractorVersion,
    input_tokens: row.inputTokens,
    output_tokens: row.outputTokens,
    cache_read_input_tokens: row.cacheReadInputTokens,
    cache_creation_input_tokens: row.cacheCreationInputTokens,
    batch: row.batch,
    stop_reason: row.stopReason,
    outcome: row.outcome,
    latency_ms: row.latencyMs,
    cost_micro_usd: row.costMicroUsd.toString(),
  };
}

const DIGITS = /^[0-9]+$/;

export class SupabaseUsageStore implements UsageStore {
  readonly #db: SupabaseClient;

  constructor(db: SupabaseClient) {
    this.#db = db;
  }

  async spentToday(businessId: string, since: Date): Promise<SpentToday> {
    const { data, error } = await this.#db.rpc("ai_spend_today", { p_business_id: businessId, p_since: since.toISOString() });
    if (error) throw new AiUsageError("ai_spend_today", error.code ?? null);
    const row = (Array.isArray(data) ? data[0] : data) as { business_micro_usd?: unknown; global_micro_usd?: unknown } | undefined;
    const b = row?.business_micro_usd;
    const g = row?.global_micro_usd;
    if (typeof b !== "string" || typeof g !== "string" || !DIGITS.test(b) || !DIGITS.test(g)) {
      throw new AiUsageError("ai_spend_today", "bad_shape");
    }
    return { business: BigInt(b), global: BigInt(g) };
  }

  async record(row: UsageRow): Promise<void> {
    const { error } = await this.#db.rpc("ai_usage_record", { p_row: usageRowToJson(row) });
    if (error) throw new AiUsageError("ai_usage_record", error.code ?? null);
  }
}
