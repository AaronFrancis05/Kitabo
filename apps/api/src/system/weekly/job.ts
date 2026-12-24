// B24 · `weekly.summary {business_id, week_start}` (plan B24 flow, flows.md §14, ADR-0050). Facts → figures →
// the database's last check → the template → the wamid. The SQL decides whether a message may go out; this
// only computes and sends. Safe to run twice (invariant 8): a sent, skipped or failed summary is never sent
// again, and a retry sends the stored figures. Logs hold ids, status and codes, never figures (SEC-14).
import type { Logger } from "../../log.ts";
import { defineJob, WEEKLY_SUMMARY, WeeklySummaryPayload, type JobDefinition } from "../jobs/registry.ts";
import { MessengerError, type Messenger } from "../whatsapp/messenger.ts";
import { isQuiet, weeklyFigures, weeklyMessage } from "./compose.ts";
import type { WeeklyStore } from "./store.ts";

/**
 * Meta's template and payment errors (V201, V207, V211). They fail the same way for every shop, so a retry
 * would only dead-letter each one and alert the admin each time (D10).
 */
export const NO_RETRY_CODES: ReadonlySet<string> = new Set(["132000", "132001", "132012", "132015", "132016", "132018", "131042"]);

export interface WeeklyDeps {
  store: Pick<WeeklyStore, "facts" | "begin" | "finish" | "closeQuiet" | "closeFailed">;
  messenger: Pick<Messenger, "sendTemplate">;
}

export type WeeklyOutcome = "missing" | "quiet" | "skipped" | "already_sent" | "failed" | "sent";

export async function runWeekly(deps: WeeklyDeps, businessId: string, weekStart: string, log: Logger): Promise<WeeklyOutcome> {
  const facts = await deps.store.facts(businessId, weekStart);
  if (facts === null) {
    log.warn("weekly_missing", { week_start: weekStart });
    return "missing";
  }
  if (isQuiet(facts)) {
    await deps.store.closeQuiet(businessId, weekStart);
    log.info("weekly_skipped", { week_start: weekStart, reason: "quiet" });
    return "quiet";
  }
  const begin = await deps.store.begin(businessId, weekStart, weeklyFigures(facts));
  if (begin.action === "skip") {
    log.info("weekly_skipped", { week_start: weekStart, reason: begin.reason });
    return "skipped";
  }
  if (begin.action === "already_sent") return "already_sent";

  let waMessageId: string;
  try {
    ({ wa_message_id: waMessageId } = await deps.messenger.sendTemplate(begin.wa_user_id, weeklyMessage(weekStart, begin.figures)));
  } catch (err) {
    if (!(err instanceof MessengerError) || err.metaCode === null || !NO_RETRY_CODES.has(err.metaCode)) throw err;
    await deps.store.closeFailed(businessId, weekStart, err.metaCode);
    log.error("weekly_template_error", { week_start: weekStart, meta_code: err.metaCode, details: err.details });
    return "failed";
  }
  await deps.store.finish(businessId, weekStart, waMessageId);
  log.info("weekly_sent", { week_start: weekStart });
  return "sent";
}

export function makeWeeklySummaryJob(deps: WeeklyDeps): JobDefinition {
  return defineJob({
    type: WEEKLY_SUMMARY,
    queue: "scheduled",
    payload: WeeklySummaryPayload,
    handle: async ({ business_id, week_start }, ctx) => {
      await runWeekly(deps, business_id, week_start, ctx.log.child({ business_id }));
    },
  });
}
