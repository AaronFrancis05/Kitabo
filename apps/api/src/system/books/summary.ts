// B20 step 10 · `wa.summary {business_id}` (queue `notify`, plan D5 and flow step 4). One reply per
// business after its uploads go quiet: books.extract queues this job with a SUMMARY_QUIET_S (20 s) delay after each source
// finishes. The handler asks `wa_summary_claim`: busy (a source is still being read, or one finished
// under SUMMARY_QUIET_S ago) → wait another quiet period; empty → done; claimed → read the claimed sources' facts,
// compose one text per contact (pure `summaryText`, ≤ 600 characters) and send it with the fixed key
// `sum:<claim>:<n>`, then `wa_summary_done`. A rerun gets the same claim back, so the same keys, so no
// second send (invariant 8). The business comes from the payload but every read is filtered by it and the
// claim returns only that business's links (SEC-26). Logs carry ids and counts only (SEC-14).
import type { Logger } from "../../log.ts";
import type { Queue } from "../jobs/queue.ts";
import { Defer, defineJob, WA_REVIEW, WA_SUMMARY, WaSummaryPayload, type JobDefinition } from "../jobs/registry.ts";
import type { ReviewStore } from "./review-loop.ts";
import { MAX_REPLY_CHARS, sendText, type SendDeps } from "../whatsapp/send.ts";
import type { SourceKind } from "./route.ts";
import type { LinkWaitingFor, SourceStatus } from "./store.ts";

/** The quiet period before the reply (B20 D5, 20 s since ADR-0020), in seconds. books.extract delays its enqueue by the same. */
export const SUMMARY_QUIET_S = 20;

/** One linked transaction as the summary sees it. `others`: it is also proved by a source outside this batch. */
export interface SummaryTxn {
  id: string;
  status: string;
  /** Statement rows only: the scored signals include balance_reconciled / the hard rules include reconciliation_failed. */
  balanced: boolean;
  unbalanced: boolean;
  others: boolean;
}

/** One claimed source with what the owner should hear about it. */
export interface SummarySource {
  sourceId: string;
  waUserId: string;
  kind: SourceKind;
  status: SourceStatus;
  waitingFor: LinkWaitingFor | null;
  txns: SummaryTxn[];
}

const STATEMENTS: ReadonlySet<SourceKind> = new Set(["momo_statement", "airtel_statement", "bank_statement"]);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface SummaryCounts {
  /** Sources read into the books (extracted). */
  read: number;
  /** Distinct, non-merged payments those sources prove. */
  payments: number;
  /** Of those, already proved by an earlier upload. */
  known: number;
  needsReview: number;
  balanced: number;
  unbalanced: number;
  receipts: number;
  voice: number;
  failed: number;
  /** B22: voice notes Kitabo couldn't hear (Sunbird failed, nothing heard, or nothing about money). */
  voiceFailed: number;
}

/** The facts of one contact's batch. Pure. A payment proved by two sources of the batch counts once. */
export function summaryCounts(sources: readonly SummarySource[]): SummaryCounts {
  const c: SummaryCounts = { read: 0, payments: 0, known: 0, needsReview: 0, balanced: 0, unbalanced: 0, receipts: 0, voice: 0, failed: 0, voiceFailed: 0 };
  const seen = new Map<string, SummaryTxn>();
  for (const s of sources) {
    if (s.waitingFor === "image_model") { c.receipts++; continue; }
    if (s.waitingFor === "voice_model") { c.voice++; continue; }
    if (s.waitingFor === "voice_language") continue; // the language question was its reply (B22 D1)
    if (s.status === "failed") {
      if (s.kind === "voice_note") c.voiceFailed++;
      else c.failed++;
      continue;
    }
    if (s.status !== "extracted") continue; // nothing to say yet (should not be claimed)
    c.read++;
    const live = s.txns.filter((t) => t.status !== "merged");
    for (const t of live) if (!seen.has(t.id)) seen.set(t.id, t);
    if (STATEMENTS.has(s.kind)) {
      // Only rows this statement added carry its reconciliation; rows matched to older ones carry theirs.
      const own = live.filter((t) => !t.others);
      if (own.some((t) => t.unbalanced)) c.unbalanced++;
      else if (own.some((t) => t.balanced)) c.balanced++;
    }
  }
  for (const t of seen.values()) {
    c.payments++;
    if (t.others) c.known++;
    if (t.status === "needs_review") c.needsReview++;
  }
  return c;
}

/**
 * The reply (D5), under 600 characters for any counts (product rule). No tax figures, so no
 * "estimate" label. Null when there is nothing to say. Plain English; Luganda copy comes with the
 * language setting (F13).
 */
export function summaryText(c: SummaryCounts): string | null {
  const lines: string[] = [];
  if (c.read > 0) {
    if (c.payments === 0) {
      lines.push(`I read ${plural(c.read, "upload", "uploads")} but found no payments in ${c.read === 1 ? "it" : "them"}.`);
    } else {
      const known = c.known === 0 ? "" : ` (${c.known === c.payments ? (c.payments === 1 ? "it was" : "all were") : `${c.known} were`} already in your books)`;
      lines.push(`I read ${plural(c.read, "upload", "uploads")} and found ${plural(c.payments, "payment", "payments")}${known}.`);
    }
    if (c.balanced > 0) {
      lines.push(c.balanced === 1 && c.unbalanced === 0
        ? "Your statement balances: the opening and closing balances match the payments."
        : `${plural(c.balanced, "statement balances", "statements balance")}: the opening and closing balances match the payments.`);
    }
    if (c.unbalanced > 0) {
      // B21 D4: these rows are never asked on WhatsApp; the fix is the original file.
      lines.push(`${plural(c.unbalanced, "statement doesn't", "statements don't")} add up, so I've put ${c.unbalanced === 1 ? "its" : "their"} payments aside. Please resend the original ${c.unbalanced === 1 ? "PDF" : "PDFs"}.`);
    }
    if (c.needsReview > 0) {
      lines.push(`${plural(c.needsReview, "payment needs", "payments need")} your answer before ${c.needsReview === 1 ? "it goes" : "they go"} in your books.`);
    } else if (c.payments > 0) {
      lines.push("Nothing needs your answer.");
    }
  }
  if (c.failed > 0) {
    lines.push(`I couldn't read ${plural(c.failed, "file", "files")}. Please send a statement PDF, or forward the MoMo SMS.`);
  }
  if (c.receipts > 0) {
    lines.push(`I've kept ${plural(c.receipts, "receipt photo", "receipt photos")}. Reading receipts is coming soon, and I'll add ${c.receipts === 1 ? "it" : "them"} then.`);
  }
  // One voice line. A note is unheard only with the Sunbird key set, and waits for voice_model only
  // without it (B22 D7), so one batch never needs both; this keeps every reply under 600 characters.
  if (c.voiceFailed > 0) {
    lines.push(`I couldn't hear ${plural(c.voiceFailed, "voice note", "voice notes")}. Please type ${c.voiceFailed === 1 ? "it" : "them"} instead.`);
  } else if (c.voice > 0) {
    lines.push(`I've kept ${plural(c.voice, "voice note", "voice notes")}. Voice notes are coming soon, and I'll add ${c.voice === 1 ? "it" : "them"} then.`);
  }
  if (lines.length === 0) return null;
  const text = lines.join("\n");
  if ([...text].length > MAX_REPLY_CHARS) throw new Error("summaryText: over the reply limit"); // the max-count tests keep this unreachable
  return text;
}

export type ClaimResult =
  | { status: "busy" }
  | { status: "empty" }
  | { status: "claimed"; claim: string; items: { source_id: string; wa_user_id: string; waiting_for: LinkWaitingFor | null }[] };

export interface SummaryStore {
  summaryClaim(businessId: string, quietS: number): Promise<ClaimResult>;
  /** The claimed sources of this business with their linked transactions; other businesses' ids are ignored. */
  summaryFacts(businessId: string, sourceIds: readonly string[]): Promise<Omit<SummarySource, "waUserId" | "waitingFor">[]>;
  summaryDone(claim: string): Promise<number>;
}

export interface WaSummaryDeps {
  store: SummaryStore;
  send: SendDeps<"sendText">;
  /** Defaults to SUMMARY_QUIET_S. */
  quietS?: number;
  /** B21: after each contact's summary, queue their review questions and send the first (flow step 1). */
  review?: { store: Pick<ReviewStore, "plan">; queue: Pick<Queue, "send"> };
}

export const summaryKey = (claim: string, n: number) => `sum:${claim}:${n}`;

/** Runs one summary for a business; exported for tests. Returns a Defer while the business is busy. */
export async function runSummary(deps: WaSummaryDeps, businessId: string, log: Logger, now: () => number): Promise<void | Defer> {
  const quiet = deps.quietS ?? SUMMARY_QUIET_S;
  const claim = await deps.store.summaryClaim(businessId, quiet);
  if (claim.status === "busy") {
    log.info("books_summary_busy");
    return new Defer({ untilMs: now() + quiet * 1000 });
  }
  if (claim.status === "empty") {
    log.info("books_summary_empty");
    return;
  }
  const facts = new Map((await deps.store.summaryFacts(businessId, claim.items.map((i) => i.source_id))).map((f) => [f.sourceId, f]));
  // One reply per contact, in a fixed order so a rerun derives the same keys.
  const byUser = new Map<string, SummarySource[]>();
  for (const it of claim.items) {
    const f = facts.get(it.source_id);
    if (!f) continue; // not this business's source: never reported (SEC-26)
    const list = byUser.get(it.wa_user_id) ?? [];
    list.push({ ...f, waUserId: it.wa_user_id, waitingFor: it.waiting_for });
    byUser.set(it.wa_user_id, list);
  }
  const users = [...byUser.keys()].sort();
  for (const [n, user] of users.entries()) {
    const counts = summaryCounts(byUser.get(user)!);
    const text = summaryText(counts);
    if (text === null) continue;
    const out = await sendText(deps.send, user, text, summaryKey(claim.claim, n));
    if (out.result === "outside_window") log.warn("books_summary_outside_window", { claim: claim.claim });
    else if (deps.review) {
      // D3, D12: up to 10 questions, oldest rows first; the first one follows this reply. A rerun
      // re-plans (safe) and the job resends the same asked question under the same key.
      const queued = await deps.review.store.plan(businessId, user);
      if (queued > 0) await deps.review.queue.send("notify", WA_REVIEW, { business_id: businessId, wa_user_id: user });
      log.info("review_planned", { claim: claim.claim, queued });
    }
    log.info("books_summary_sent", {
      claim: claim.claim, result: out.result, read: counts.read, payments: counts.payments, needs_review: counts.needsReview,
      failed: counts.failed, voice_failed: counts.voiceFailed, waiting: counts.receipts + counts.voice,
    });
  }
  const done = await deps.store.summaryDone(claim.claim);
  log.info("books_summary_done", { claim: claim.claim, sources: done });
}

export function makeWaSummaryJob(deps: WaSummaryDeps): JobDefinition {
  return defineJob({
    type: WA_SUMMARY,
    queue: "notify",
    payload: WaSummaryPayload,
    handle: async ({ business_id }, ctx) => runSummary(deps, business_id, ctx.log.child({ business_id }), ctx.now),
  });
}
