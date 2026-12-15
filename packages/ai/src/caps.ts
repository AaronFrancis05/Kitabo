// Daily spend caps (ADR-0013, SEC-05, invariant 15). Checked before every model call. The day
// starts at 00:00 Africa/Kampala; the clock is injected (invariant 4).
import { nextLocalMidnightWithJitter } from "@kitabo/domain";
import { CapReached } from "./errors.ts";

export const KAMPALA = "Africa/Kampala";
const DAY_MS = 24 * 60 * 60 * 1000;

/** One ai_usage row: one model attempt (ADR-0009 §7). */
export interface UsageRow {
  businessId: string;
  sourceId: string | null;
  jobQueue: string | null;
  jobMsgId: number | null;
  purpose: string;
  attempt: 1 | 2;
  modelRequested: string;
  modelUsed: string | null;
  promptVersion: string;
  extractorVersion: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  batch: boolean;
  stopReason: string | null;
  outcome: "ok" | "invalid" | "refused" | "truncated" | "error";
  latencyMs: number;
  costMicroUsd: bigint;
}

export interface SpentToday {
  business: bigint;
  global: bigint;
}

/** Port over ai_usage (D4); apps/api/src/system/ai-usage.ts implements it. */
export interface UsageStore {
  spentToday(businessId: string, since: Date): Promise<SpentToday>;
  record(row: UsageRow): Promise<void>;
}

export interface Caps {
  businessDailyMicroUsd: bigint;
  globalDailyMicroUsd: bigint;
}

/** A structural subset of the API logger, so this package needs no app import (ADR-0001). */
export interface AiLogger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

/**
 * 00:00 Kampala at or before `now`. Kampala has no DST, so the next local midnight after
 * (now − 24 h) is today's midnight, and equals `now` when now is exactly midnight.
 */
export function startOfKampalaDay(now: Date): Date {
  return nextLocalMidnightWithJitter(new Date(now.getTime() - DAY_MS), KAMPALA, 0);
}

export const ALERT_PCT = 80n;

/**
 * Throws CapReached when the business or the global spend today is at or over its cap, so no
 * model call happens. Logs ai_spend_threshold once a total reaches 80% (business id only).
 */
export async function checkCaps(args: {
  store: UsageStore;
  caps: Caps;
  businessId: string;
  now: Date;
  rand: number;
  log: AiLogger;
}): Promise<void> {
  const { store, caps, businessId, now, rand, log } = args;
  const spent = await store.spentToday(businessId, startOfKampalaDay(now));
  const over = (s: bigint, cap: bigint) => s >= cap;
  const near = (s: bigint, cap: bigint) => s * 100n >= cap * ALERT_PCT;
  const scope = over(spent.global, caps.globalDailyMicroUsd) ? "global" : over(spent.business, caps.businessDailyMicroUsd) ? "business" : null;
  if (scope) {
    log.warn("ai_cap_reached", { scope, business_id: businessId });
    throw new CapReached({ scope, untilMs: nextLocalMidnightWithJitter(now, KAMPALA, rand).getTime() });
  }
  if (near(spent.business, caps.businessDailyMicroUsd)) log.warn("ai_spend_threshold", { scope: "business", business_id: businessId });
  if (near(spent.global, caps.globalDailyMicroUsd)) log.warn("ai_spend_threshold", { scope: "global" });
}
