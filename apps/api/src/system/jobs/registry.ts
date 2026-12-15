// Job types: each one names its queue, a strict Zod schema for its payload and, once built, a
// handler. Payloads carry ids only, never message bodies or phones (D5, SEC-14, SEC-35).
// business_id, where present, comes from this payload, which only trusted SQL wrote (D6, SEC-26).
// Internal to the API, so it stays out of packages/contracts.
import { z } from "zod";
import type { Logger } from "../../log.ts";
import type { AiRunner } from "../ai.ts";
import type { QueueName } from "./queue.ts";

/** A handler returns or throws this when the job must wait, e.g. at the spend cap (ADR-0013 §3). */
export class Defer extends Error {
  readonly untilMs: number;
  constructor({ untilMs }: { untilMs: number }) {
    super("job deferred");
    this.name = "Defer";
    this.untilMs = untilMs;
  }
}

export interface JobContext {
  log: Logger;
  queue: QueueName;
  msgId: number;
  readCt: number;
  now: () => number;
  /** The model runner (B08). Wrap calls in deferOnCap() so a spend cap becomes a Defer. */
  ai?: AiRunner;
}

export interface JobDefinition<P = unknown> {
  type: string;
  queue: QueueName;
  payload: z.ZodType<P>;
  /**
   * Must be idempotent by a natural key: at-least-once delivery runs it twice when it outlives
   * its visibility timeout (invariant 8, V23). Absent until the feature that owns it ships.
   */
  handle?: (payload: P, ctx: JobContext) => Promise<void | Defer>;
}

export type Registry = ReadonlyMap<string, JobDefinition>;

export function defineJob<P>(def: JobDefinition<P>): JobDefinition {
  return def as unknown as JobDefinition;
}

export function createRegistry(defs: readonly JobDefinition[]): Registry {
  const map = new Map<string, JobDefinition>();
  for (const d of defs) {
    if (map.has(d.type)) throw new Error(`duplicate job type ${d.type}`);
    map.set(d.type, d);
  }
  return map;
}

/** The admin alert for a dead letter. B18 adds its handler (Messenger); until then it waits. */
export const ADMIN_ALERT = "admin_alert";

export const adminAlertJob = defineJob({
  type: ADMIN_ALERT,
  queue: "notify",
  payload: z.object({ failure_id: z.string().min(1).max(64) }).strict(),
});

/** A no-op job that proves the pipeline end to end. Idempotent: it only logs. */
export const pingJob = defineJob({
  type: "system.ping",
  queue: "scheduled",
  payload: z.object({ ping_id: z.uuid(), business_id: z.uuid().optional() }).strict(),
  handle: async (payload, ctx) => {
    ctx.log.info("job_ping", { ping_id: payload.ping_id });
  },
});

/** The job types deployed today. Later features add theirs here. */
export function defaultRegistry(): Registry {
  return createRegistry([adminAlertJob, pingJob]);
}
