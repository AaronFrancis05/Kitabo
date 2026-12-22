// The drain loop (ADR-0003, flows §11, D14). It reads each queue in turn and runs every job
// through its handler, with exactly these transitions:
//   ok → delete · Defer → re-send with delay, read_ct 0 · bad payload → dead
//   error on read 1–2 → retry after 30 s / 120 s · error on read 3+ → dead (archive, record, alert)
// Delivery is at least once: a crash between handler and delete runs the job again, which is
// safe because handlers are idempotent (invariant 8).
import { scrub, type Logger } from "../../log.ts";
import type { AiRunner } from "../ai.ts";
import { onFailure } from "./backoff.ts";
import { Defer, PARKABLE, type Registry } from "./registry.ts";
import { QUEUES, type JobMessage, type Queue, type QueueName } from "./queue.ts";

/** Seconds a read job stays hidden while it runs (D14). */
export const DRAIN_VT_S = 120;
export const DRAIN_BATCH = 5;
/** One job per read: five voice notes could outlast the 120 s lease and be read, and paid for, twice (B22). */
export const ONE_AT_A_TIME: ReadonlySet<QueueName> = new Set(["extract"]);
/** Bounds one drain even where the platform gives no deadline (D14). */
export const DRAIN_MAX_MESSAGES = 200;
/** Stop taking work when less than this remains before the platform's deadline (V32). */
export const DRAIN_DEADLINE_MARGIN_MS = 5_000;
/** A parkable job with no handler yet (PARKABLE: wa.ingest and admin_alert without WhatsApp settings) waits this long, at read_ct 0. */
export const PARK_S = 900;
/** The longest deferral the SQL accepts (2 days). */
const MAX_DEFER_S = 172_800;

export type StopReason = "empty" | "deadline" | "max_messages";

export interface DrainResult {
  processed: number;
  deferred: number;
  retried: number;
  dead: number;
  parked: number;
  stopped_by: StopReason;
}

export interface DrainOptions {
  queue: Queue;
  registry: Registry;
  log: Logger;
  now: () => number;
  /** Epoch ms when the platform cuts the invocation off, or null (Runtime.deadline). */
  deadline: () => number | null;
  queues?: readonly QueueName[];
  maxMessages?: number;
  /** Handed to handlers as ctx.ai (B08). */
  ai?: AiRunner;
}

type Outcome = "processed" | "deferred" | "retried" | "dead" | "parked";

function detailOf(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : "non-error thrown";
  return String(scrub(raw)).slice(0, 500);
}

export async function drain(opts: DrainOptions): Promise<DrainResult> {
  const { queue, registry, log, now } = opts;
  const queues = opts.queues ?? QUEUES;
  const max = opts.maxMessages ?? DRAIN_MAX_MESSAGES;
  const result: DrainResult = { processed: 0, deferred: 0, retried: 0, dead: 0, parked: 0, stopped_by: "empty" };
  let taken = 0;

  const outOfTime = () => {
    const d = opts.deadline();
    return d !== null && d - now() < DRAIN_DEADLINE_MARGIN_MS;
  };

  async function fail(m: JobMessage, code: string, err: unknown): Promise<Outcome> {
    const action = onFailure(m.readCt);
    if (action.kind === "retry") {
      await queue.retryLater(m.queue, m.msgId, action.delayS);
      log.warn("job_retry", { queue: m.queue, msg_id: m.msgId, job_type: m.type, read_ct: m.readCt, error_code: code, delay_s: action.delayS });
      return "retried";
    }
    return dead(m, code, err);
  }

  async function dead(m: JobMessage, code: string, err: unknown): Promise<Outcome> {
    const failureId = await queue.deadLetter(m.queue, m.msgId, code, err === null ? null : detailOf(err));
    log.error("job_dead", { queue: m.queue, msg_id: m.msgId, job_type: m.type, read_ct: m.readCt, error_code: code, failure_id: failureId });
    return "dead";
  }

  async function defer(m: JobMessage, untilMs: number): Promise<Outcome> {
    const delayS = Math.min(MAX_DEFER_S, Math.max(1, Math.ceil((untilMs - now()) / 1000)));
    await queue.defer(m.queue, m.msgId, delayS);
    log.info("job_deferred", { queue: m.queue, msg_id: m.msgId, job_type: m.type, delay_s: delayS });
    return "deferred";
  }

  async function runOne(m: JobMessage): Promise<Outcome> {
    const def = registry.get(m.type);
    if (!def || def.queue !== m.queue) return fail(m, "unknown_job_type", null);
    if (!def.handle) {
      // Parkable types wait for their handler (B18 D7: wa.ingest and admin_alert until the
      // WhatsApp settings exist) instead of dead-lettering.
      if (PARKABLE.has(m.type)) {
        await queue.defer(m.queue, m.msgId, PARK_S);
        return "parked";
      }
      return fail(m, "no_handler", null);
    }
    const parsed = def.payload.safeParse(m.payload);
    // Retrying won't fix a payload no schema accepts (D5).
    if (!parsed.success) return dead(m, "invalid_payload", null);
    try {
      const out = await def.handle(parsed.data, { log, queue: m.queue, msgId: m.msgId, readCt: m.readCt, now, ai: opts.ai });
      if (out instanceof Defer) return defer(m, out.untilMs);
    } catch (err) {
      if (err instanceof Defer) return defer(m, err.untilMs);
      return fail(m, "handler_failed", err);
    }
    await queue.delete(m.queue, m.msgId);
    return "processed";
  }

  for (;;) {
    let found = false;
    for (const q of queues) {
      if (taken >= max) {
        result.stopped_by = "max_messages";
        return result;
      }
      if (outOfTime()) {
        result.stopped_by = "deadline";
        return result;
      }
      const batch = await queue.read(q, DRAIN_VT_S, Math.min(ONE_AT_A_TIME.has(q) ? 1 : DRAIN_BATCH, max - taken));
      for (const m of batch) {
        found = true;
        taken += 1;
        result[await runOne(m)] += 1;
      }
    }
    if (!found) return result;
  }
}
