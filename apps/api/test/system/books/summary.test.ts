// B20 step 10 · the batched summary reply (D5): copy under 600 characters at any counts, the counting
// rules, and the job's busy / claimed / rerun behaviour with fake stores (the DB side is in
// test/system/db/books-summary.test.ts).
import { describe, expect, it } from "vitest";
import { createLogger } from "../../../src/log.ts";
import {
  runSummary, summaryCounts, summaryKey, summaryText, SUMMARY_QUIET_S,
  type ClaimResult, type SummaryCounts, type SummarySource, type SummaryStore, type SummaryTxn,
} from "../../../src/system/books/summary.ts";
import { Defer, WA_REVIEW } from "../../../src/system/jobs/registry.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { MAX_REPLY_CHARS, type SendDeps } from "../../../src/system/whatsapp/send.ts";

const ZERO: SummaryCounts = { read: 0, payments: 0, known: 0, needsReview: 0, balanced: 0, unbalanced: 0, receipts: 0, voice: 0, failed: 0, voiceFailed: 0 };
const KEYS = Object.keys(ZERO) as (keyof SummaryCounts)[];
const len = (s: string) => [...s].length;

describe("summaryText", () => {
  it("stays under 600 characters for every mix of 0, 1, 2 and huge counts", () => {
    const values = [0, 1, 2, 9_999_999];
    let longest = 0;
    let texts = 0;
    const total = values.length ** KEYS.length;
    for (let i = 0; i < total; i++) {
      const c = { ...ZERO };
      let k = i;
      for (const key of KEYS) { c[key] = values[k % values.length]!; k = Math.floor(k / values.length); }
      const t = summaryText(c);
      if (t === null) continue;
      texts++;
      longest = Math.max(longest, len(t));
    }
    expect(texts).toBeGreaterThan(800_000);
    expect(longest).toBeLessThanOrEqual(MAX_REPLY_CHARS);
  }, 60_000); // 4^10 mixes since B22 added voiceFailed

  it("every line at the maximum count fits", () => {
    const max = Object.fromEntries(KEYS.map((k) => [k, 99_999_999])) as unknown as SummaryCounts;
    const t = summaryText(max)!;
    expect(t.split("\n")).toHaveLength(7);
    expect(len(t)).toBeLessThanOrEqual(MAX_REPLY_CHARS);
  });

  it("nothing to say → null", () => {
    expect(summaryText(ZERO)).toBeNull();
  });

  it("a typical batch reads plainly", () => {
    expect(summaryText({ ...ZERO, read: 3, payments: 59, known: 2, needsReview: 4, balanced: 1, receipts: 1 })).toBe(
      "I read 3 uploads and found 59 payments (2 were already in your books).\n" +
      "Your statement balances: the opening and closing balances match the payments.\n" +
      "4 payments need your answer before they go in your books.\n" +
      "I've kept 1 receipt photo. Reading receipts is coming soon, and I'll add it then.",
    );
    expect(summaryText({ ...ZERO, read: 1, payments: 1, unbalanced: 1, needsReview: 1 })).toBe(
      "I read 1 upload and found 1 payment.\n" +
      "1 statement doesn't add up, so I've put its payments aside. Please resend the original PDF.\n" +
      "1 payment needs your answer before it goes in your books.",
    );
    expect(summaryText({ ...ZERO, read: 2, payments: 2, unbalanced: 2 })).toContain("their payments aside. Please resend the original PDFs.");
    expect(summaryText({ ...ZERO, read: 1, payments: 1 })).toBe("I read 1 upload and found 1 payment.\nNothing needs your answer.");
    expect(summaryText({ ...ZERO, read: 2, payments: 3, known: 3 })).toContain("(all were already in your books)");
    expect(summaryText({ ...ZERO, read: 1 })).toBe("I read 1 upload but found no payments in it.");
    expect(summaryText({ ...ZERO, failed: 2, voice: 1 })).toBe(
      "I couldn't read 2 files. Please send a statement PDF, or forward the MoMo SMS.\n" +
      "I've kept 1 voice note. Voice notes are coming soon, and I'll add it then.",
    );
  });
});

const txn = (id: string, x: Partial<SummaryTxn> = {}): SummaryTxn => ({ id, status: "confirmed", balanced: false, unbalanced: false, others: false, ...x });
const src = (x: Partial<SummarySource>): SummarySource => ({
  sourceId: crypto.randomUUID(), waUserId: "UG.a", kind: "text_message", status: "extracted", waitingFor: null, txns: [], ...x,
});

describe("summaryCounts", () => {
  it("counts a payment proved by two uploads of the batch once; merged rows not at all", () => {
    const c = summaryCounts([
      src({ kind: "sms_forward", txns: [txn("a", { status: "needs_review" })] }),
      src({ kind: "airtel_statement", txns: [txn("a", { status: "needs_review", balanced: true }), txn("b", { balanced: true }), txn("m", { status: "merged" })] }),
    ]);
    expect(c).toMatchObject({ read: 2, payments: 2, needsReview: 1, balanced: 1, unbalanced: 0, known: 0 });
  });

  it("a statement's balance comes from its own rows only; rows from earlier uploads count as known", () => {
    const c = summaryCounts([
      src({ kind: "airtel_statement", txns: [txn("x", { others: true, unbalanced: true }), txn("y", { others: true })] }),
      src({ kind: "momo_statement", txns: [txn("z", { unbalanced: true }), txn("w", { balanced: true })] }),
    ]);
    expect(c).toMatchObject({ payments: 4, known: 2, balanced: 0, unbalanced: 1 });
  });

  it("waiting and failed sources are reported, not read", () => {
    const c = summaryCounts([
      src({ kind: "receipt_image", status: "stored", waitingFor: "image_model" }),
      src({ kind: "voice_note", status: "stored", waitingFor: "voice_model" }),
      src({ kind: "momo_statement", status: "failed" }),
    ]);
    expect(c).toEqual({ ...ZERO, receipts: 1, voice: 1, failed: 1 });
  });
});

// ---------------------------------------------------------------- the job with fakes

/** The outbound log as send.ts uses it: one row per key. */
function outbound(): SendDeps<"sendText">["store"] & { keys: string[] } {
  const rows = new Map<string, string | null>();
  const s = {
    keys: [] as string[],
    async outboundBegin(key: string) {
      s.keys.push(key);
      if (rows.has(key) && rows.get(key) !== null) return { action: "already_sent" as const, wa_message_id: rows.get(key)! };
      rows.set(key, null);
      return { action: "send" as const };
    },
    async outboundFinish(key: string, id: string) { rows.set(key, id); return true; },
  };
  return s;
}

function fakeStore(claims: ClaimResult[], facts: Omit<SummarySource, "waUserId" | "waitingFor">[]): SummaryStore & { done: string[]; quiet: number[] } {
  const s = {
    done: [] as string[], quiet: [] as number[],
    async summaryClaim(_b: string, q: number) { s.quiet.push(q); return claims.shift() ?? { status: "empty" as const }; },
    async summaryFacts(_b: string, ids: readonly string[]) { return facts.filter((f) => ids.includes(f.sourceId)); },
    async summaryDone(c: string) { s.done.push(c); return 1; },
  };
  return s;
}

const log = createLogger({ sink: () => {} });
const NOW = 1_700_000_000_000;
const CLAIM = "11111111-1111-4111-8111-111111111111";
const S1 = "22222222-2222-4222-8222-222222222222";
const S2 = "33333333-3333-4333-8333-333333333333";
const FOREIGN = "44444444-4444-4444-8444-444444444444";

describe("runSummary", () => {
  it("busy → waits one more quiet period, sends nothing", async () => {
    const store = fakeStore([{ status: "busy" }], []);
    const mem = new MemoryMessenger();
    const out = await runSummary({ store, send: { store: outbound(), messenger: mem } }, "b", log, () => NOW);
    expect(out).toBeInstanceOf(Defer);
    expect((out as Defer).untilMs).toBe(NOW + SUMMARY_QUIET_S * 1000);
    expect(store.quiet).toEqual([SUMMARY_QUIET_S]);
    expect(mem.sent).toHaveLength(0);
  });

  it("claimed → one reply per contact with a fixed key, then done; a rerun of the same claim sends nothing new", async () => {
    const claimed: ClaimResult = {
      status: "claimed", claim: CLAIM,
      items: [
        { source_id: S1, wa_user_id: "UG.owner", waiting_for: null },
        { source_id: S2, wa_user_id: "UG.owner", waiting_for: null },
        { source_id: FOREIGN, wa_user_id: "UG.owner", waiting_for: null }, // no facts: not this business's
      ],
    };
    const facts = [
      { sourceId: S1, kind: "text_message" as const, status: "extracted" as const, txns: [txn("a")] },
      { sourceId: S2, kind: "sms_forward" as const, status: "extracted" as const, txns: [txn("b", { status: "needs_review" })] },
    ];
    const store = fakeStore([claimed, claimed], facts);
    const mem = new MemoryMessenger();
    const ob = outbound();
    const deps = { store, send: { store: ob, messenger: mem } };
    expect(await runSummary(deps, "b", log, () => NOW)).toBeUndefined();
    expect(await runSummary(deps, "b", log, () => NOW)).toBeUndefined();
    expect(mem.sent).toHaveLength(1);
    expect(mem.sent[0]!.to).toBe("UG.owner");
    expect(mem.sent[0]!.body).toBe("I read 2 uploads and found 2 payments.\n1 payment needs your answer before it goes in your books.");
    expect(ob.keys).toEqual([summaryKey(CLAIM, 0), summaryKey(CLAIM, 0)]);
    expect(store.done).toEqual([CLAIM, CLAIM]);
  });

  it("B21: after a contact's summary, plans their review questions and queues wa.review; nothing when none queued", async () => {
    const claimed: ClaimResult = { status: "claimed", claim: CLAIM, items: [{ source_id: S2, wa_user_id: "UG.owner", waiting_for: null }] };
    const facts = [{ sourceId: S2, kind: "sms_forward" as const, status: "extracted" as const, txns: [txn("b", { status: "needs_review" })] }];
    const planned: string[] = [];
    const jobs: unknown[] = [];
    const review = {
      store: { async plan(b: string, u: string) { planned.push(`${b}|${u}`); return planned.length === 1 ? 3 : 0; } }, // the 2nd run: e.g. all answered meanwhile
      queue: { async send(q: string, t: string, p: Record<string, unknown>) { jobs.push([q, t, p]); return 1; } },
    };
    const deps = { store: fakeStore([claimed, claimed], facts), send: { store: outbound(), messenger: new MemoryMessenger() }, review };
    await runSummary(deps, "b", log, () => NOW);
    await runSummary(deps, "b", log, () => NOW); // a rerun plans again (safe in SQL); 0 queued → no job
    expect(planned).toEqual(["b|UG.owner", "b|UG.owner"]);
    expect(jobs).toEqual([["notify", WA_REVIEW, { business_id: "b", wa_user_id: "UG.owner" }]]);
  });

  it("empty → nothing sent, nothing marked", async () => {
    const store = fakeStore([{ status: "empty" }], []);
    const mem = new MemoryMessenger();
    await runSummary({ store, send: { store: outbound(), messenger: mem } }, "b", log, () => NOW);
    expect(mem.sent).toHaveLength(0);
    expect(store.done).toEqual([]);
  });
});

describe("voice notes in the summary (B22 step 8)", () => {
  const src = (n: number, over: Partial<SummarySource>): SummarySource =>
    ({ sourceId: `s${n}`, waUserId: "u", kind: "voice_note", status: "stored", waitingFor: null, txns: [], ...over });

  it("an unheard note is its own line, not an unreadable file", () => {
    const c = summaryCounts([src(1, { status: "failed" }), src(2, { kind: "momo_statement", status: "failed" })]);
    expect(c).toMatchObject({ voiceFailed: 1, failed: 1 });
    expect(summaryText({ ...ZERO, voiceFailed: 1 })).toBe("I couldn't hear 1 voice note. Please type it instead.");
    expect(summaryText({ ...ZERO, voiceFailed: 2 })).toBe("I couldn't hear 2 voice notes. Please type them instead.");
  });

  it("a note waiting for the language question says nothing more: the question was its reply (D1)", () => {
    const c = summaryCounts([src(1, { waitingFor: "voice_language" })]);
    expect(c).toEqual(ZERO);
    expect(summaryText(c)).toBeNull();
  });

  it("an unheard note replaces the 'coming soon' line, which only shows without the Sunbird key (D7)", () => {
    const t = summaryText({ ...ZERO, voice: 1, voiceFailed: 1 })!;
    expect(t).toContain("couldn't hear");
    expect(t).not.toContain("coming soon");
  });
});
