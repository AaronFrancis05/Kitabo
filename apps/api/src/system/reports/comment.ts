// B25 · The report's AI comment, prepared ahead by batch (ADR-0051, flows §15). Off unless REPORT_COMMENT_ENABLED.
//   submit:  facts → cap check → report_comment_begin [tx] → create the batch [network] → report_comment_submitted [tx] → queue collect
//   collect: look every 30 minutes → ai_usage row → check the words → report_comment_finish [tx]
// Each step can run twice. A crash between creating the batch and saving its id costs one more batch; only one is
// saved. Every failure ends the same way: a report without a comment. Logs hold ids and outcomes only (SEC-14).
import { createHash } from "node:crypto";
import {
  AiTransportError, collectBatch, commentFault, commentUserTurn, fillComment, isTransient, REPORT_COMMENT, REPORT_COMMENT_PROMPT, REPORT_COMMENT_VERSION,
  ReportCommentOutput, submitBatch, type BatchDeps, type BatchInput, type CommentFacts, type CommentValues,
} from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { businessDate, parseBusinessDate, resolvePeriod, type BusinessDate, type DateRange } from "@kitabo/domain";
import { z } from "zod";
import type { Logger } from "../../log.ts";
import { deferOnCap } from "../ai.ts";
import type { Queue } from "../jobs/queue.ts";
import { Defer, defineJob, REPORT_COMMENT_COLLECT, REPORT_COMMENT_SUBMIT, ReportCommentPayload, type JobContext, type JobDefinition } from "../jobs/registry.ts";
import { isWholeMonth, reportFigures, type ReportFigures } from "./figures.ts";
import type { CommentStore, ReportFacts, ReportStore } from "./store.ts";
import { monthName, sayMoney } from "./words.ts";

/** Most batches end within an hour (V229). */
export const COLLECT_EVERY_S = 1800;
/** Batches end within 24 hours (V229). Twice that, and Kitabo stops looking. */
export const COLLECT_FOR_MS = 48 * 3_600_000;
/** A submit that still can't get through on its third read gives up, instead of a dead letter and an alert per shop. */
const LAST_READ = 3;

const PACK_NAMES = new Map(z.object({ categories: z.array(z.object({ code: z.string(), name_en: z.string() })) }).parse(ugCategories).categories.map((c) => [c.code, c.name_en]));
/** A category name the shop typed never reaches the model (ADR-0012). */
const seenName = (code: string) => PACK_NAMES.get(code) ?? "another cost";

export interface CommentMaterial {
  /** What the model sees. */
  facts: CommentFacts;
  /** What the owner reads: the same, with the shop's own category names. */
  values: CommentValues;
  hash: string;
}

/** The figures as words the model may place. The hash covers all it was shown, so a late correction drops the comment. */
export function commentMaterial(f: ReportFigures): CommentMaterial {
  const say = sayMoney(f.currency);
  const month = monthName(f.start), before = f.before && monthName(resolvePeriod("last_month", f.start)!.start);
  const [profit, loss] = [BigInt(f.totals.profit), -BigInt(f.totals.profit)];
  const change = (now: string, then: string) => {
    const d = BigInt(now) - BigInt(then);
    return d === 0n ? `the same as ${before}` : `${say(d)} ${d > 0n ? "more" : "less"} than ${before}`;
  };
  const costs = f.costs.filter((c) => BigInt(c.amount) > 0n);
  const shared: CommentValues = {
    month, sales: say(BigInt(f.totals.sales)), costs: say(BigInt(f.totals.costs)),
    ...(before === null ? {} : { month_before: before }),
    ...(BigInt(f.totals.other_income) > 0n ? { other_income: say(BigInt(f.totals.other_income)) } : {}),
    ...(profit > 0n ? { profit: say(profit) } : loss > 0n ? { loss: `${say(loss)} more than your sales` } : {}),
    ...(costs[0] ? { top_cost: say(BigInt(costs[0].amount)) } : {}),
    ...(costs[1] ? { second_cost: say(BigInt(costs[1].amount)) } : {}),
    ...(f.before === null ? {} : {
      sales_change: change(f.totals.sales, f.before.sales), costs_change: change(f.totals.costs, f.before.costs),
      // "You earned UGX 5,000 less than October" says nothing true about a month that made a loss.
      ...(profit > 0n && BigInt(f.before.profit) > 0n ? { profit_change: change(f.totals.profit, f.before.profit) } : {}),
    }),
  };
  const names = (of: (c: ReportFigures["costs"][number]) => string): CommentValues => ({
    ...(costs[0] ? { top_cost_name: of(costs[0]) } : {}), ...(costs[1] ? { second_cost_name: of(costs[1]) } : {}),
  });
  const facts: CommentFacts = {
    placeholders: { ...shared, ...names((c) => seenName(c.code)) },
    costs: costs.map((c) => ({ name: seenName(c.code), amount: say(BigInt(c.amount)), month_before: c.before === null ? null : say(BigInt(c.before)) })),
  };
  return {
    facts, values: { ...shared, ...names((c) => c.name) },
    hash: createHash("sha256").update(`${REPORT_COMMENT_VERSION} ${commentUserTurn(facts)}`).digest("hex"),
  };
}

/** The month's comment with its figures in, or null: none is ready, the figures have changed, or it isn't a finished month. */
export function readyComment(facts: ReportFacts, figures: ReportFigures): string | null {
  if (facts.comment === null || !isWholeMonth(figures)) return null;
  const { values, hash } = commentMaterial(figures);
  return hash === facts.comment.facts_hash ? fillComment(facts.comment.sentences, values) : null;
}

export interface CommentDeps {
  store: Pick<ReportStore, "facts"> & CommentStore;
  business(id: string): Promise<{ timezone: string }>;
  queue: Pick<Queue, "send">;
  /** Built per job, so its log lines carry the shop. */
  ai(log: Logger): BatchDeps;
}
type Payload = z.infer<typeof ReportCommentPayload>;

export type CommentOutcome = "not_over" | "no_records" | "queued" | "closed" | "submitted" | "ready" | "rejected" | "failed";

const input = (p: Payload, ctx: JobContext): BatchInput<z.infer<typeof ReportCommentOutput.zod>> => ({
  purpose: REPORT_COMMENT, promptId: REPORT_COMMENT_PROMPT, schema: ReportCommentOutput, businessId: p.business_id,
  job: { queue: ctx.queue, msgId: ctx.msgId }, extractorVersion: REPORT_COMMENT_VERSION,
});
const monthOf = (start: BusinessDate): DateRange => {
  const next = Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0);
  return { start, end: parseBusinessDate(new Date(next).toISOString().slice(0, 10)) };
};
async function material(deps: CommentDeps, businessId: string, range: DateRange): Promise<CommentMaterial | null> {
  const facts = await deps.store.facts(businessId, range);
  return facts === null || facts.period.sums.length === 0 ? null : commentMaterial(reportFigures(facts, range, null));
}

export async function submitComment(deps: CommentDeps, p: Payload, ctx: JobContext): Promise<CommentOutcome> {
  const { business_id: shop, month_start } = p;
  const range = monthOf(parseBusinessDate(month_start));
  const { timezone } = await deps.business(shop);
  if (businessDate(new Date(ctx.now()), timezone) <= range.end) return "not_over";
  const m = await material(deps, shop, range);
  if (m === null) return "no_records";
  const collect = () => deps.queue.send("scheduled", REPORT_COMMENT_COLLECT, { business_id: shop, month_start }, COLLECT_EVERY_S);

  const at: { stop: CommentOutcome } = { stop: "closed" };
  let made: { batchId: string } | null;
  try {
    made = await submitBatch(deps.ai(ctx.log), { ...input(p, ctx), user: commentUserTurn(m.facts) }, async () => {
      const row = await deps.store.commentBegin(shop, month_start, m.hash, REPORT_COMMENT_PROMPT);
      if (row.status === "submitting" && row.facts_hash === m.hash) return true;
      if (row.status === "submitting") { // corrected since the first try: the row keeps the old figures' hash
        await deps.store.commentFinish(shop, month_start, "failed", null);
        at.stop = "failed";
      } else if (row.status === "submitted") at.stop = "queued";
      return false;
    });
  } catch (err) {
    if (isTransient(err) ? ctx.readCt < LAST_READ : !(err instanceof AiTransportError)) throw err;
    await deps.store.commentFinish(shop, month_start, "failed", null);
    return "failed";
  }
  if (made !== null) {
    at.stop = "submitted";
    // Another run saved its batch first. That one is read; this one was paid for and is left.
    if (!(await deps.store.commentSubmitted(shop, month_start, made.batchId))) ctx.log.warn("report_comment_extra_batch", { month: month_start.slice(0, 7) });
  }
  // Also when an earlier run saved the batch and stopped before this line.
  if (at.stop === "submitted" || at.stop === "queued") await collect();
  return at.stop;
}

export async function collectComment(deps: CommentDeps, p: Payload, ctx: JobContext): Promise<CommentOutcome | Defer> {
  const { business_id: shop, month_start } = p;
  const row = await deps.store.commentRow(shop, month_start);
  if (row === null || row.status !== "submitted" || row.batch_id === null) return "closed";
  const finish = async (status: "ready" | "rejected" | "failed", sentences: string[] | null, why?: string): Promise<CommentOutcome> => {
    if (!(await deps.store.commentFinish(shop, month_start, status, sentences))) return "closed";
    if (why !== undefined) ctx.log.warn("report_comment_dropped", { month: month_start.slice(0, 7), reason: why });
    return status;
  };
  const again = () => (ctx.now() - row.updated_at.getTime() > COLLECT_FOR_MS ? finish("failed", null, "too_late") : new Defer({ untilMs: ctx.now() + COLLECT_EVERY_S * 1000 }));

  let got;
  try {
    got = await collectBatch(deps.ai(ctx.log), input(p, ctx), row.batch_id);
  } catch (err) {
    if (isTransient(err)) return again();
    if (!(err instanceof AiTransportError)) throw err;
    return finish("failed", null, "provider");
  }
  if (got.outcome === "running") return again();
  if (got.outcome === "error") return finish("failed", null, got.reason);
  if (got.outcome !== "ok") return finish("rejected", null, got.outcome);

  const m = await material(deps, shop, monthOf(parseBusinessDate(month_start)));
  if (m === null || m.hash !== row.facts_hash) return finish("rejected", null, "figures_changed");
  const offered = new Set(Object.keys(m.values));
  const fault = got.data.sentences.map((s) => commentFault(s, offered)).find((f) => f !== null);
  return fault === undefined ? finish("ready", got.data.sentences) : finish("rejected", null, fault);
}

export function makeReportCommentJobs(deps: CommentDeps): { submit: JobDefinition; collect: JobDefinition } {
  const job = (type: string, run: typeof collectComment): JobDefinition => defineJob({
    type, queue: "scheduled", payload: ReportCommentPayload,
    handle: async (p, ctx) => {
      const log = ctx.log.child({ business_id: p.business_id });
      const out = await deferOnCap(() => run(deps, p, { ...ctx, log }));
      if (out instanceof Defer) return out;
      log.info("report_comment", { step: type, month: p.month_start.slice(0, 7), result: out });
    },
  });
  return { submit: job(REPORT_COMMENT_SUBMIT, submitComment), collect: job(REPORT_COMMENT_COLLECT, collectComment) };
}
