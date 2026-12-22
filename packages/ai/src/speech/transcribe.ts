// transcribeWithCaps: the one way any code reaches a speech provider (ADR-0021, ADR-0013, invariant 15).
// Cap check → one call → one ai_usage row, written before any return or throw. A failed call is charged its
// full length: we can't see whether it was billed, so the cap over-counts rather than under-counts.
// Throws CapReached (the job waits) or SpeechToTextError. Logs never carry the transcript (SEC-14).
import { checkCaps, type AiLogger, type Caps, type UsageStore } from "../caps.ts";
import { SpeechToTextError, type SpeechInput, type SpeechToText, type Transcript } from "./speech-to-text.ts";

export const SPEECH_PURPOSE = "speech_to_text";
/** There is no prompt; the column needs a version, so this names the request settings. */
export const SPEECH_PROMPT_VERSION = "speech_to_text@1";

export interface SpeechDeps {
  stt: SpeechToText;
  usage: UsageStore;
  caps: Caps;
  log: AiLogger;
  /** Injected clock, ms since the epoch (invariant 4). */
  now: () => number;
  /** In [0, 1): jitter for the deferral time. */
  rand: () => number;
  /** SUNBIRD_MICRO_USD_PER_MINUTE: the price isn't published, so it is configuration (D8). */
  microUsdPerMinute: bigint;
}

export interface SpeechContext {
  /** From the job row (invariant 1). */
  businessId: string;
  sourceId: string | null;
  job: { queue: string; msgId: number } | null;
  extractorVersion: string;
}

const MS_PER_MINUTE = 60_000n;

/** Length × rate, rounded up once, in integers (invariant 3). Sunbird bills per second, not per minute (V102). */
export function speechCostMicroUsd(durationMs: number, microUsdPerMinute: bigint): bigint {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new RangeError("durationMs must be a positive integer");
  if (microUsdPerMinute < 0n) throw new RangeError("microUsdPerMinute must not be negative");
  return (BigInt(durationMs) * microUsdPerMinute + MS_PER_MINUTE - 1n) / MS_PER_MINUTE;
}

export async function transcribeWithCaps(deps: SpeechDeps, input: SpeechInput, ctx: SpeechContext): Promise<Transcript> {
  const cost = speechCostMicroUsd(input.durationMs, deps.microUsdPerMinute); // a bad length throws before any call
  await checkCaps({ store: deps.usage, caps: deps.caps, businessId: ctx.businessId, now: new Date(deps.now()), rand: deps.rand(), log: deps.log });

  const started = deps.now();
  const record = async (outcome: "ok" | "error", stopReason: string | null) => {
    const latencyMs = Math.max(0, deps.now() - started);
    deps.log.info("ai_attempt", {
      purpose: SPEECH_PURPOSE, attempt: 1, model_requested: deps.stt.model, outcome, stop_reason: stopReason,
      audio_ms: input.durationMs, cost_micro_usd: cost.toString(), latency_ms: latencyMs,
    });
    try {
      await deps.usage.record({
        businessId: ctx.businessId, sourceId: ctx.sourceId, jobQueue: ctx.job?.queue ?? null, jobMsgId: ctx.job?.msgId ?? null,
        purpose: SPEECH_PURPOSE, attempt: 1, modelRequested: deps.stt.model, modelUsed: outcome === "ok" ? deps.stt.model : null,
        promptVersion: SPEECH_PROMPT_VERSION, extractorVersion: ctx.extractorVersion,
        inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0,
        batch: false, stopReason, outcome, latencyMs, costMicroUsd: cost,
      });
    } catch {
      // Keep the paid-for transcript, as run() does.
      deps.log.error("ai_usage_write_failed", { purpose: SPEECH_PURPOSE, attempt: 1 });
    }
  };

  let transcript: Transcript;
  try {
    transcript = await deps.stt.transcribe(input);
  } catch (err) {
    await record("error", err instanceof SpeechToTextError ? err.errorClass : "unknown");
    throw err;
  }
  await record("ok", null);
  return transcript;
}
