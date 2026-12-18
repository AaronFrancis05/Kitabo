// B21 step 8 · the review intercept and wa.review with fake stores (the SQL side is pgTAP 102 and the
// api-db end-to-end test). Keys make every rerun send nothing new (invariant 8); a foreign tap gets no
// reply and a warn log with ids only (D9); text is an answer only to the open question (D10).
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import {
  answerReplyKey, answerReview, makeWaReviewJob, questionKey, type OpenQuestion, type ReviewDeps, type ReviewStore,
} from "../../../src/system/books/review-loop.ts";
import { STALE_TEXT, type ReviewQuestionView, type ReviewResult } from "../../../src/system/books/review.ts";
import { WA_REVIEW } from "../../../src/system/jobs/registry.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import type { InboundRow } from "../../../src/system/whatsapp/onboarding/store.ts";
import { memoryLog } from "../../helpers.ts";

const pack = validateCategoryPack(ugCategories);
const BIZ = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const Q = "0b6f2c7e-3a1d-4c2b-9e8f-1a2b3c4d5e6f";
const RQ = "1c7f3d8e-4b2e-4d3c-8f9a-2b3c4d5e6f70";
const IN = "5d8e4f9a-5c3f-4e4d-9a0b-3c4d5e6f7081";
const USER = "UG.owner";

const view = (step: ReviewQuestionView["step"], id = Q): ReviewQuestionView => ({
  question_id: id, step, guess: { kind: "expense", category_code: "uncategorised" }, amount_minor: "80000",
  currency: "UGX", direction: "out", business_date: "2026-03-05", counterparty: "Mukasa Traders",
});

function fakeStore(opts: { result?: ReviewResult; open?: OpenQuestion | null; next?: (ReviewQuestionView | null)[] } = {}) {
  const calls: unknown[][] = [];
  const next = [...(opts.next ?? [])];
  const store: ReviewStore = {
    async plan() { return 0; },
    async open(u) { calls.push(["open", u]); return opts.open ?? null; },
    async next(u) { calls.push(["next", u]); return next.length > 1 ? next.shift()! : (next[0] ?? null); },
    async answer(...a) { calls.push(["answer", ...a]); return opts.result ?? { result: "confirmed", kind: "expense" }; },
    async rule(...a) { calls.push(["rule", ...a]); return opts.result ?? { result: "rule_created", kind: "expense" }; },
  };
  return { store, calls };
}

function deps(store: ReviewStore) {
  const rows = new Map<string, string | null>();
  const keys: string[] = [];
  const jobs: unknown[] = [];
  const mem = new MemoryMessenger("wamid.review");
  const d: ReviewDeps = {
    store, pack,
    queue: { async send(q, t, p) { jobs.push([q, t, p]); return 1; } },
    send: {
      messenger: mem,
      store: {
        async outboundBegin(key: string) {
          keys.push(key);
          const id = rows.get(key);
          if (id) return { action: "already_sent" as const, wa_message_id: id };
          rows.set(key, null);
          return { action: "send" as const };
        },
        async outboundFinish(key: string, id: string) { rows.set(key, id); return true; },
      },
    },
  };
  return { d, mem, keys, jobs };
}

const msg = (type: string, payload: unknown, id = IN): InboundRow =>
  ({ id, wa_user_id: USER, type, payload, status: "received" }) as unknown as InboundRow;
const tap = (id: string) => msg("interactive", { interactive: { type: "button_reply", button_reply: { id, title: "x" } } });
const text = (body: string) => msg("text", { text: { body } });

describe("answerReview (flow step 3)", () => {
  it("[Yes]: answers in SQL with the inbound row, replies once, queues the next question; a rerun sends nothing new", async () => {
    const { store, calls } = fakeStore({ result: { result: "confirmed", kind: "expense" } });
    const { d, mem, keys, jobs } = deps(store);
    expect(await answerReview(d, tap(`rv:${Q}:y`), BIZ, memoryLog().log)).toEqual({ result: "confirmed", replay: false });
    await answerReview(d, tap(`rv:${Q}:y`), BIZ, memoryLog().log);
    expect(calls.filter((c) => c[0] === "answer")).toEqual([
      ["answer", USER, Q, "y", IN, null], ["answer", USER, Q, "y", IN, null],
    ]);
    expect(mem.sent.map((m) => m.body)).toEqual(["Got it: an expense."]);
    expect(keys).toEqual([answerReplyKey(IN), answerReplyKey(IN)]);
    expect(jobs[0]).toEqual(["notify", WA_REVIEW, { business_id: BIZ, wa_user_id: USER }]);
  });

  it("a foreign tap: no reply, no next question, a warn log with ids only (D9)", async () => {
    const { store } = fakeStore({ result: { result: "foreign" } });
    const { d, mem, jobs } = deps(store);
    const ml = memoryLog();
    expect(await answerReview(d, tap(`rv:${Q}:y`), BIZ, ml.log)).toEqual({ result: "foreign", replay: false });
    expect(mem.sent).toHaveLength(0);
    expect(jobs).toHaveLength(0);
    const warn = ml.parsed().find((l) => l.event === "review_foreign_tap");
    expect(warn).toMatchObject({ level: "warn", question_id: Q, inbound_id: IN, business_id: BIZ });
  });

  it("a stale tap gets \"already have it\" and nothing else", async () => {
    const { store } = fakeStore({ result: { result: "stale" } });
    const { d, mem, jobs } = deps(store);
    await answerReview(d, tap(`rv:${Q}:x`), BIZ, memoryLog().log);
    expect(mem.sent.map((m) => m.body)).toEqual([STALE_TEXT]);
    expect(jobs).toHaveLength(0);
  });

  it("[No, change]: no text reply; the same question is sent again at step 2", async () => {
    const { store } = fakeStore({ result: { result: "change" }, next: [view("change")] });
    const { d, mem, keys, jobs } = deps(store);
    await answerReview(d, tap(`rv:${Q}:c`), BIZ, memoryLog().log);
    expect(mem.sent).toHaveLength(1);
    expect(mem.sent[0]!.buttons?.map((b) => b.title)).toEqual(["Stock", "Expense", "My own use"]);
    expect(keys).toEqual([questionKey(Q, "change")]);
    expect(jobs).toHaveLength(0);
  });

  it("step 2 passes the pack-default category for the kind", async () => {
    const { store, calls } = fakeStore({ result: { result: "changed", kind: "stock_purchase" } });
    const { d } = deps(store);
    await answerReview(d, tap(`rv:${Q}:k:stock_purchase`), BIZ, memoryLog().log);
    await answerReview(d, tap(`rv:${Q}:k:capital_in`), BIZ, memoryLog().log);
    expect(calls.filter((c) => c[0] === "answer").map((c) => [c[3], c[5]])).toEqual([["k:stock_purchase", "stock"], ["k:capital_in", "owner_capital"]]);
  });

  it("an offer: the reply, then the rule question at once (no job)", async () => {
    const { store } = fakeStore({ result: { result: "confirmed", kind: "expense", offer_rule: true, rule_question_id: RQ }, next: [view("rule", RQ)] });
    const { d, mem, jobs } = deps(store);
    await answerReview(d, tap(`rv:${Q}:y`), BIZ, memoryLog().log);
    expect(mem.sent.map((m) => m.buttons?.map((b) => b.id) ?? m.body)).toEqual([
      "Got it: an expense.", [`rv:${RQ}:ry`, `rv:${RQ}:rn`],
    ]);
    expect(jobs).toHaveLength(0);
  });

  it("rule answers go to review_rule as yes / no", async () => {
    const { store, calls } = fakeStore({ result: { result: "rule_declined" } });
    const { d } = deps(store);
    await answerReview(d, tap(`rv:${RQ}:ry`), BIZ, memoryLog().log);
    await answerReview(d, tap(`rv:${RQ}:rn`), BIZ, memoryLog().log);
    expect(calls.filter((c) => c[0] === "rule")).toEqual([["rule", USER, RQ, true, IN], ["rule", USER, RQ, false, IN]]);
  });

  it("typed text answers only the open question; other text and other taps go on to the upload path (D10)", async () => {
    const open: OpenQuestion = { question_id: Q, step: "guess", direction: "out" };
    const a = fakeStore({ open });
    expect(await answerReview(deps(a.store).d, text("Yes"), BIZ, memoryLog().log)).toEqual({ result: "confirmed", replay: false });
    expect(a.calls.find((c) => c[0] === "answer")).toEqual(["answer", USER, Q, "y", IN, null]);

    const b = fakeStore({ open });
    expect(await answerReview(deps(b.store).d, text("SENT UGX 5,000 to JOHN"), BIZ, memoryLog().log)).toBeNull();
    const none = fakeStore({ open: null });
    expect(await answerReview(deps(none.store).d, text("yes"), BIZ, memoryLog().log)).toBeNull();
    const other = fakeStore();
    expect(await answerReview(deps(other.store).d, tap("ob:agree"), BIZ, memoryLog().log)).toBeNull();
    expect(await answerReview(deps(other.store).d, tap(`rv:${Q}:k:transfer`), BIZ, memoryLog().log)).toBeNull();
    expect([...b.calls, ...none.calls, ...other.calls].some((c) => c[0] === "answer" || c[0] === "rule")).toBe(false);
  });
});

describe("wa.review (flow step 2)", () => {
  it("sends the next question with buttons under rv:<q>:<step>; a rerun sends nothing new; none left → nothing", async () => {
    const { store } = fakeStore({ next: [view("guess")] });
    const { d, mem, keys } = deps(store);
    const job = makeWaReviewJob(d);
    expect(job).toMatchObject({ type: WA_REVIEW, queue: "notify" });
    const ctx = { log: memoryLog().log } as never;
    await job.handle!({ business_id: BIZ, wa_user_id: USER }, ctx);
    await job.handle!({ business_id: BIZ, wa_user_id: USER }, ctx);
    expect(mem.sent).toHaveLength(1);
    expect(mem.sent[0]!.body).toBe("5 Mar 2026: you paid UGX 80,000 to Mukasa Traders.\nI think it's an expense. Is that right?");
    expect(keys).toEqual([questionKey(Q, "guess"), questionKey(Q, "guess")]);

    const empty = deps(fakeStore({ next: [null] }).store);
    await makeWaReviewJob(empty.d).handle!({ business_id: BIZ, wa_user_id: USER }, ctx);
    expect(empty.mem.sent).toHaveLength(0);
  });
});
