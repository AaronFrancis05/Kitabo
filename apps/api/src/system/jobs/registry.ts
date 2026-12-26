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

/** The admin alert for a dead letter. Without WhatsApp settings it has no handler and waits. */
export const ADMIN_ALERT = "admin_alert";
/** A WhatsApp message to read (B18 enqueues it; B19 handles it in whatsapp/onboarding/handler.ts). */
export const WA_INGEST = "wa.ingest";
/** Reads one stored source into the books (B20, books/jobs.ts). Payload: the source id only. */
export const BOOKS_EXTRACT = "books.extract";
/** One batched reply per business after its uploads are read (B20 D5, books/summary.ts). */
export const WA_SUMMARY = "wa.summary";
/** Sends the next review question to one contact (B21 D3, books/review-loop.ts). */
export const WA_REVIEW = "wa.review";
/** The Monday summary of one shop and week (B24, weekly/job.ts). Queued only by the SQL cron function. */
export const WEEKLY_SUMMARY = "weekly.summary";
/** Submits last month's report comment as a batch, then looks for its answer (B25, reports/comment.ts). Nothing queues the first yet (ADR-0051 §5). */
export const REPORT_COMMENT_SUBMIT = "reports.comment_submit";
export const REPORT_COMMENT_COLLECT = "reports.comment_collect";
/**
 * Job types that wait (park) for a handler instead of dead-lettering (B18 D7). They get their
 * handler only when the WhatsApp settings exist (books.extract and wa.summary also need the AI
 * settings, and the comment jobs their switch); without one they wait rather than dead-letter.
 */
export const PARKABLE: ReadonlySet<string> = new Set([ADMIN_ALERT, WA_INGEST, BOOKS_EXTRACT, WA_SUMMARY, WA_REVIEW, WEEKLY_SUMMARY, REPORT_COMMENT_SUBMIT, REPORT_COMMENT_COLLECT]);

const AdminAlertPayload = z.object({ failure_id: z.string().min(1).max(64) }).strict();

export const adminAlertJob = defineJob({ type: ADMIN_ALERT, queue: "notify", payload: AdminAlertPayload });

export interface AdminAlertDeps {
  /** The admin's BSUID (ADMIN_WA_USER_ID), or undefined when none is set. */
  adminWaUserId: string | undefined;
  /** sendText bound to the store and Messenger: (to, body, idempotencyKey). */
  send: (to: string, body: string, key: string) => Promise<{ result: "sent" | "already_sent" | "outside_window" }>;
}

/**
 * The admin alert with its handler (D9). It always completes: an alert that failed would be
 * dead-lettered, which enqueues another alert, so a Meta outage would loop. Undelivered alerts
 * are error logs instead (Sentry in B30). Idempotent by `admin_alert:<failure_id>`.
 */
export function makeAdminAlertJob(deps: AdminAlertDeps): JobDefinition {
  return defineJob({
    type: ADMIN_ALERT,
    queue: "notify",
    payload: AdminAlertPayload,
    handle: async ({ failure_id }, ctx) => {
      if (!deps.adminWaUserId) {
        ctx.log.error("admin_alert_undelivered", { failure_id, reason: "no_admin_address" });
        return;
      }
      const body = `Kitabo admin: a background job failed and was set aside. Failure id ${failure_id}. Check the dead-letter list.`;
      try {
        const out = await deps.send(deps.adminWaUserId, body, `admin_alert:${failure_id}`);
        if (out.result === "outside_window") ctx.log.error("admin_alert_undelivered", { failure_id, reason: "outside_window" });
        else ctx.log.info("admin_alert_sent", { failure_id, result: out.result });
      } catch (err) {
        ctx.log.error("admin_alert_undelivered", { failure_id, reason: "send_failed", error_class: err instanceof Error ? err.name : "unknown" });
      }
    },
  });
}

export const waIngestJob = defineJob({
  type: WA_INGEST,
  queue: "ingest",
  payload: z.object({ inbound_id: z.uuid() }).strict(),
});

export const BooksExtractPayload = z.object({ source_id: z.uuid() }).strict();
export const booksExtractJob = defineJob({ type: BOOKS_EXTRACT, queue: "extract", payload: BooksExtractPayload });

export const WaSummaryPayload = z.object({ business_id: z.uuid() }).strict();
export const waSummaryJob = defineJob({ type: WA_SUMMARY, queue: "notify", payload: WaSummaryPayload });

/** The business is logged only: review_next takes it from the contact's onboarding row (SEC-26). */
export const WaReviewPayload = z.object({ business_id: z.uuid(), wa_user_id: z.string().min(1).max(128) }).strict();
export const waReviewJob = defineJob({ type: WA_REVIEW, queue: "notify", payload: WaReviewPayload });

/** Written only by private.weekly_enqueue, so its business_id is trusted (SEC-26). */
export const WeeklySummaryPayload = z.object({ business_id: z.uuid(), week_start: z.iso.date() }).strict();
export const weeklySummaryJob = defineJob({ type: WEEKLY_SUMMARY, queue: "scheduled", payload: WeeklySummaryPayload });

/** `month_start` is the 1st of a finished month. Written only by trusted SQL or the submit job (SEC-26). */
export const ReportCommentPayload = z.object({ business_id: z.uuid(), month_start: z.iso.date().regex(/-01$/) }).strict();
export const reportCommentSubmitJob = defineJob({ type: REPORT_COMMENT_SUBMIT, queue: "scheduled", payload: ReportCommentPayload });
export const reportCommentCollectJob = defineJob({ type: REPORT_COMMENT_COLLECT, queue: "scheduled", payload: ReportCommentPayload });

/** A no-op job that proves the pipeline end to end. Idempotent: it only logs. */
export const pingJob = defineJob({
  type: "system.ping",
  queue: "scheduled",
  payload: z.object({ ping_id: z.uuid(), business_id: z.uuid().optional() }).strict(),
  handle: async (payload, ctx) => {
    ctx.log.info("job_ping", { ping_id: payload.ping_id });
  },
});

/**
 * The job types deployed today. Later features add theirs here. `ingest` is wa.ingest with its
 * handler (makeWaIngestJob, B19); `extract` and `summary` are B20's (books/wiring.ts). All are
 * passed in so this module doesn't import the WhatsApp or books code.
 */
export function defaultRegistry(
  opts: { alert?: AdminAlertDeps; ingest?: JobDefinition; extract?: JobDefinition; summary?: JobDefinition; review?: JobDefinition; weekly?: JobDefinition; comment?: { submit: JobDefinition; collect: JobDefinition } } = {},
): Registry {
  if (opts.ingest && (opts.ingest.type !== WA_INGEST || opts.ingest.queue !== "ingest")) throw new Error("ingest must be the wa.ingest job");
  if (opts.extract && (opts.extract.type !== BOOKS_EXTRACT || opts.extract.queue !== "extract")) throw new Error("extract must be the books.extract job");
  if (opts.summary && (opts.summary.type !== WA_SUMMARY || opts.summary.queue !== "notify")) throw new Error("summary must be the wa.summary job");
  if (opts.review && (opts.review.type !== WA_REVIEW || opts.review.queue !== "notify")) throw new Error("review must be the wa.review job");
  if (opts.weekly && (opts.weekly.type !== WEEKLY_SUMMARY || opts.weekly.queue !== "scheduled")) throw new Error("weekly must be the weekly.summary job");
  if (opts.comment && (opts.comment.submit.type !== REPORT_COMMENT_SUBMIT || opts.comment.collect.type !== REPORT_COMMENT_COLLECT)) throw new Error("comment must be the reports.comment_* jobs");
  return createRegistry([
    opts.alert ? makeAdminAlertJob(opts.alert) : adminAlertJob, pingJob, opts.ingest ?? waIngestJob,
    opts.extract ?? booksExtractJob, opts.summary ?? waSummaryJob, opts.review ?? waReviewJob,
    opts.weekly ?? weeklySummaryJob, opts.comment?.submit ?? reportCommentSubmitJob, opts.comment?.collect ?? reportCommentCollectJob,
  ]);
}
