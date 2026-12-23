// B21 step 8 · The review loop's I/O (plans/B21-review-loop.md flow steps 1–3, D3, D8–D10, ADR-0019).
// - `answerReview`: the intercept in the upload path, after the password intercept. A tap `rv:<q>:<a>`,
//   or text that folds to an answer of the open question, goes to `review_answer` / `review_rule`; the
//   SQL checks the question against the sender's own business, contact, step and row (SEC-07). Then the
//   reply, then the next question: step 2 or the rule question at once, else a `wa.review` job.
// - `wa.review {business_id, wa_user_id}`: `review_next` → compose (pure review.ts) → send with buttons.
// Safe to run twice (invariant 8): an answer is keyed by the inbound row in SQL (a replay returns the
// stored result), replies by `rva:<inbound>`, questions by `rv:<question>:<step>`. Logs carry ids only.
import type { CategoryPack } from "@kitabo/ai";
import { currencies } from "@kitabo/country-packs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Logger } from "../../log.ts";
import type { Queue } from "../jobs/queue.ts";
import { defineJob, WA_REVIEW, WaReviewPayload, type JobDefinition } from "../jobs/registry.ts";
import { sendButtons, sendText, type SendDeps, type SendResult } from "../whatsapp/send.ts";
import type { InboundRow } from "../whatsapp/onboarding/store.ts";
import {
  answerReply, CHANGE_KINDS, changeCategory, questionMessage, reviewInput, stepOf, typedAction,
  type ChangeKind, type ReviewAction, type ReviewQuestionView, type ReviewResult,
} from "./review.ts";
import { BooksStoreError } from "./store.ts";

// ---------------------------------------------------------------- store (migration 3)

export interface OpenQuestion {
  question_id: string;
  step: "guess" | "change" | "rule";
  direction: "in" | "out";
}

export interface ReviewStore {
  plan(businessId: string, waUserId: string): Promise<number>;
  open(waUserId: string): Promise<OpenQuestion | null>;
  next(waUserId: string): Promise<ReviewQuestionView | null>;
  answer(waUserId: string, questionId: string, action: string, inboundId: string, categoryCode: string | null): Promise<ReviewResult>;
  rule(waUserId: string, questionId: string, yes: boolean, inboundId: string): Promise<ReviewResult>;
}

const Step = z.enum(["guess", "change", "rule"]);
const Direction = z.enum(["in", "out"]);
const Open = z.object({ question_id: z.uuid(), step: Step, direction: Direction });
const Next = z.object({
  question_id: z.uuid(),
  step: Step,
  guess: z.object({ kind: z.string().optional(), category_code: z.string().nullish() }),
  amount_minor: z.string().regex(/^\d{1,18}$/),
  currency: z.string().regex(/^[A-Z]{3}$/),
  direction: Direction,
  business_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  counterparty: z.string().nullable(),
});
const Result = z.object({
  result: z.enum(["confirmed", "changed", "rejected", "change", "stale", "foreign", "rule_created", "rule_declined"]),
  kind: z.string().optional(),
  category_code: z.string().nullish(),
  offer_rule: z.boolean().optional(),
  rule_question_id: z.uuid().optional(),
  counterparty: z.string().nullish(),
  replay: z.boolean().optional(),
});

export function createReviewStore(db: SupabaseClient): ReviewStore {
  async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new BooksStoreError(fn, error.code ?? null);
    return data;
  }
  function parse<T>(fn: string, schema: z.ZodType<T>, data: unknown): T {
    const p = schema.safeParse(data);
    if (!p.success) throw new BooksStoreError(fn, "shape");
    return p.data;
  }
  return {
    async plan(businessId, waUserId) {
      return parse("review_plan", z.number().int().min(0), await rpc("review_plan", { p_business: businessId, p_wa_user: waUserId }));
    },
    async open(waUserId) {
      const data = await rpc("review_open", { p_wa_user: waUserId });
      return data === null ? null : parse("review_open", Open, data);
    },
    async next(waUserId) {
      const data = await rpc("review_next", { p_wa_user: waUserId });
      return data === null ? null : parse("review_next", Next, data);
    },
    async answer(waUserId, questionId, action, inboundId, categoryCode) {
      return parse("review_answer", Result, await rpc("review_answer", {
        p_wa_user: waUserId, p_question: questionId, p_action: action, p_inbound: inboundId, p_category_code: categoryCode,
      }));
    },
    async rule(waUserId, questionId, yes, inboundId) {
      return parse("review_rule", Result, await rpc("review_rule", { p_wa_user: waUserId, p_question: questionId, p_yes: yes, p_inbound: inboundId }));
    },
  };
}

// ---------------------------------------------------------------- shared

export interface ReviewDeps {
  store: ReviewStore;
  send: SendDeps<"sendText" | "sendButtons">;
  queue: Pick<Queue, "send">;
  pack: CategoryPack;
}

export const answerReplyKey = (inboundId: string) => `rva:${inboundId}`;
export const questionKey = (questionId: string, step: string) => `rv:${questionId}:${step}`;

export function exponentOf(code: string): number {
  const c = (currencies as ReadonlyArray<{ code: string; exponent: number }>).find((x) => x.code === code);
  if (!c) throw new Error("review: unknown currency");
  return c.exponent;
}

/**
 * Sends the contact's asked question (or asks the oldest queued one). `none` when nothing is left;
 * `already_sent` when that question went out before and is still open.
 */
export async function sendNextQuestion(
  deps: ReviewDeps, waUserId: string, log: Logger,
): Promise<SendResult["result"] | "none"> {
  const q = await deps.store.next(waUserId);
  if (q === null) return "none";
  const m = questionMessage(q, deps.pack, exponentOf(q.currency));
  const out = await sendButtons(deps.send, waUserId, m.body, m.buttons, questionKey(q.question_id, q.step));
  if (out.result === "outside_window") log.warn("review_outside_window", { question_id: q.question_id });
  else log.info("review_question_sent", { question_id: q.question_id, step: q.step, result: out.result });
  return out.result;
}

// ---------------------------------------------------------------- the intercept (flow step 3)

export type ReviewOutcome = { result: ReviewResult["result"]; replay: boolean };

const directionOf = (kind: ChangeKind): "in" | "out" => ((CHANGE_KINDS.in as readonly string[]).includes(kind) ? "in" : "out");

/**
 * The review answer this message carries, applied, or null when it carries none (then the upload path
 * runs as before, D10). A tap is resolved by the SQL whatever question it names; typed text counts only
 * against the contact's open question.
 */
export async function answerReview(deps: ReviewDeps, msg: InboundRow, businessId: string, log: Logger): Promise<ReviewOutcome | null> {
  const input = reviewInput({ type: msg.type, payload: msg.payload });
  let questionId: string;
  let action: ReviewAction;
  if (input.kind === "tap") {
    ({ questionId, action } = input);
  } else if (input.kind === "text") {
    const open = await deps.store.open(msg.wa_user_id);
    if (open === null) return null;
    const typed = typedAction(open.step, open.direction, input.text);
    if (typed === null) return null;
    questionId = open.question_id;
    action = typed;
  } else {
    return null;
  }
  const l = log.child({ business_id: businessId, question_id: questionId });

  let r: ReviewResult;
  if (stepOf(action) === "rule") {
    r = await deps.store.rule(msg.wa_user_id, questionId, action === "ry", msg.id);
  } else {
    let category: string | null = null;
    if (action.startsWith("k:")) {
      const kind = action.slice(2) as ChangeKind;
      category = changeCategory(deps.pack, kind, directionOf(kind));
      if (category === null) throw new Error("review: the pack has no category for this kind");
    }
    r = await deps.store.answer(msg.wa_user_id, questionId, action, msg.id, category);
  }
  const replay = r.replay === true;

  if (r.result === "foreign") {
    // D9: another business's or contact's question. No reply; ids only.
    l.warn("review_foreign_tap", { inbound_id: msg.id });
    return { result: r.result, replay };
  }
  const text = answerReply(r, deps.pack);
  if (text !== null) {
    const out = await sendText(deps.send, msg.wa_user_id, text, answerReplyKey(msg.id));
    if (out.result === "outside_window") l.warn("review_outside_window", { inbound_id: msg.id });
  }
  l.info("review_answered", { inbound_id: msg.id, result: r.result, offer_rule: r.offer_rule === true, replay });

  if (r.result === "change" || r.offer_rule === true) {
    await sendNextQuestion(deps, msg.wa_user_id, l); // step 2, or the rule question: asked by the SQL already
  } else if (r.result !== "stale") {
    await deps.queue.send("notify", WA_REVIEW, { business_id: businessId, wa_user_id: msg.wa_user_id });
  }
  return { result: r.result, replay };
}

// ---------------------------------------------------------------- wa.review (flow step 2)

export function makeWaReviewJob(deps: ReviewDeps): JobDefinition {
  return defineJob({
    type: WA_REVIEW,
    queue: "notify",
    payload: WaReviewPayload,
    handle: async ({ business_id, wa_user_id }, ctx) => {
      const log = ctx.log.child({ business_id });
      if ((await sendNextQuestion(deps, wa_user_id, log)) === "none") log.info("review_none_left");
    },
  });
}
