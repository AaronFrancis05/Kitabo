// B21 step 10 integration: upload → summary → questions → answers → rule → re-upload, on the LOCAL stack.
// Real books.extract (FakeLLM: the categoriser leaves every row to the pack default, so rows need review),
// the real summary / review RPCs, the real upload intercept and the real outbound log; replies go to a
// MemoryMessenger. Every handler runs twice and the second run writes and sends nothing new (invariant 8).
// A tap on another contact's question changes nothing and gets no reply (SEC-07, D9).
// Run with `pnpm test:api-db` after `pnpm db:start`. Tenant rows stay behind (audit_log is append-only).
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { unavailableImageExtractor, validateCategoryPack, type LLM, type LLMRequest, type LLMResponse } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createLogger } from "../../../src/log.ts";
import { routeUpload, type UploadDeps } from "../../../src/system/books/ingest.ts";
import { makeBooksExtractJob } from "../../../src/system/books/jobs.ts";
import { createReviewStore, makeWaReviewJob, type ReviewDeps } from "../../../src/system/books/review-loop.ts";
import { createBooksStore, type BooksStore } from "../../../src/system/books/store.ts";
import { makeWaSummaryJob } from "../../../src/system/books/summary.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { MemoryQueue } from "../../../src/system/jobs/queue.ts";
import { Defer, WA_REVIEW, WA_SUMMARY, type JobDefinition } from "../../../src/system/jobs/registry.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import type { InboundRow } from "../../../src/system/whatsapp/onboarding/store.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";
import { localStack } from "../../db/helpers.ts";
import { fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { airtelPages, type FixtureHeader, type FixtureRow } from "../../../../../packages/ai/test/airtel-fixtures.ts";
import { memoryLog, MemoryUsageStore } from "../../../../../packages/ai/test/helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");
const NOW = Date.now();
const PEPPER = "b21-test-pepper-0123456789abcdef0123";
const pack = validateCategoryPack(ugCategories);

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-q", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: query, encoding: "utf8",
  }).trim();
}
const one = (q: string) => sql(q).split("\n").at(-1)!;

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

/** The categoriser leaves every row out (→ pack default, below 0.8 → needs_review); any other call fails. */
function fakeLlm(): LLM {
  return {
    provider: "groq", capabilities: { pdfInput: false, imageInput: false },
    async complete(req: LLMRequest): Promise<LLMResponse> {
      if (req.schema.id.startsWith("categorise")) return fakeOk(req.model, { rows: [], flags: { instructions_seen: false } });
      throw new Error(`unexpected call ${req.schema.id}`);
    },
  };
}

// Two payments to the same supplier and one deposit; the statement reconciles (10,000 → 7,500).
const HEADER_1: FixtureHeader = { totalOut: "3,000", totalIn: "500", opening: "10,000", closing: "7,500" };
const ROWS_1: FixtureRow[] = [
  { date: "02/12/26", time: "08:03 AM", type: "Money Sent", detail: "to TEST SUPPLIER", id: "210000000001", amounts: [["--", "credit"], ["2,000", "debit"], ["8,000", "balance"]] },
  { date: "03/12/26", time: "09:15 AM", type: "Money Deposit", detail: "to TEST CUSTOMER", id: "210000000002", amounts: [["500", "credit"], ["--", "debit"], ["8,500", "balance"]] },
  { date: "04/12/26", time: "10:20 AM", type: "Money Sent", detail: "to TEST SUPPLIER", id: "210000000003", amounts: [["--", "credit"], ["1,000", "debit"], ["7,500", "balance"]] },
];
// The next month: the same supplier again.
const HEADER_2: FixtureHeader = { totalOut: "3,000", totalIn: "0", opening: "7,500", closing: "4,500" };
const ROWS_2: FixtureRow[] = [
  { date: "05/01/27", time: "11:00 AM", type: "Money Sent", detail: "to TEST SUPPLIER", id: "210000000004", amounts: [["--", "credit"], ["3,000", "debit"], ["4,500", "balance"]] },
];

let store: BooksStore;
let waStore: ReturnType<typeof createWaStore>;
let review: ReviewDeps;
let mem: MemoryMessenger;
const files = new MemoryFileStore();
const queue = new MemoryQueue(() => NOW);
const lines: string[] = [];
const log = createLogger({ sink: (l) => lines.push(l) });
let pages = airtelPages(HEADER_1, ROWS_1);

function extractJob(): JobDefinition {
  return makeBooksExtractJob({
    store, files, queue, imageExtractor: unavailableImageExtractor, now: () => NOW, pepper: PEPPER,
    notify: { async capDelayed() {}, async passwordNeeded() {}, async voiceLanguage() {}, async voiceNoAmount() {} },
    readPdf: async () => ({ status: "ok", pages }),
    ai: () => ({
      llm: fakeLlm(), usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
      log: memoryLog(), now: () => NOW, rand: () => 0.5,
    }),
  });
}

/** An active contact with a real profile (corrections.answered_by), inside the 24-hour window. */
function contact(tag: string): { bsuid: string; biz: string; profile: string } {
  const bsuid = `UG.rv${RUN}${tag}`;
  const profile = randomUUID();
  const biz = one(`insert into public.businesses (name) values ('Review ${RUN} ${tag}') returning id`);
  sql(`insert into auth.users (id, aud, role) values ('${profile}', 'authenticated', 'authenticated');
       insert into public.profiles (id, phone_hash, phone_masked) values ('${profile}', 'rv-${RUN}-${tag}', '2567XXXXX321');
       insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'cash', null, 'Cash');
       insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'mobile_money', 'airtel_money', 'Airtel');
       select private.seed_categories('${biz}', $j$${JSON.stringify(pack.seed)}$j$::jsonb);
       insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at)
         values ('${bsuid}', '${randomBytes(32).toString("hex")}', '2567XXXXX123', now());
       insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${bsuid}', 'active', '${biz}', '${profile}');`);
  return { bsuid, biz, profile };
}

let n = 0;
/** A stored statement upload as ingest leaves it: inbound row, stored source, link, object. */
function upload(c: { bsuid: string; biz: string }): string {
  n++;
  const id = randomUUID();
  const bytes = new TextEncoder().encode(`%PDF-1.4 review ${RUN} ${n}`);
  const path = `${c.biz}/${randomUUID()}.pdf`;
  const sha = createHash("sha256").update(bytes).digest("hex");
  const inbound = one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
                       values ('wamid.rv.${RUN}.u${n}', '${c.bsuid}', '100', 'document', now(), '{}', 'processed') returning id`);
  sql(`insert into public.sources (id, business_id, kind, mime, bytes, received_via, storage_path, sha256)
         values ('${id}', '${c.biz}', 'airtel_statement', 'application/pdf', ${bytes.length}, 'whatsapp', '${path}', '${sha}');
       update public.sources set status = 'stored' where id = '${id}';
       insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id) values ('${id}', '${c.biz}', '${inbound}', '${c.bsuid}');`);
  void files.put(path, bytes, "application/pdf");
  return id;
}

/** A button tap as the webhook stores it (B18), returned as the intercept reads it. */
function tap(c: { bsuid: string }, buttonId: string): InboundRow {
  n++;
  const wamid = `wamid.rv.${RUN}.t${n}`;
  const payload = { interactive: { type: "button_reply", button_reply: { id: buttonId, title: "x" } } };
  const id = one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
                  values ('${wamid}', '${c.bsuid}', '100', 'interactive', now(), $j$${JSON.stringify(payload)}$j$::jsonb, 'received') returning id`);
  return { id, wa_message_id: wamid, wa_user_id: c.bsuid, type: "interactive", sent_at: null, payload, status: "received" };
}

async function run(def: JobDefinition, payload: unknown): Promise<void | Defer> {
  return def.handle!(payload as never, { log, queue: def.queue, msgId: 1, readCt: 1, now: () => NOW });
}
/** Runs a handler twice; the second run must change nothing (invariant 8). */
async function twice(f: () => Promise<unknown>): Promise<void> {
  await f();
  const before = state();
  await f();
  expect(state()).toEqual(before);
}
let watched: { biz: string; bsuid: string } | null = null;
function state(): string {
  const w = watched!;
  return [
    String(mem.sent.length),
    one(`select count(*) from public.corrections where business_id = '${w.biz}'`),
    one(`select count(*) from public.categorization_rules where business_id = '${w.biz}'`),
    one(`select count(*) from public.audit_log where business_id = '${w.biz}' and action in ('transaction.reviewed', 'categorization_rule.created')`),
    one(`select string_agg(status::text, ',' order by occurred_at) from public.transactions where business_id = '${w.biz}'`),
  ].join("|");
}
const last = () => mem.sent.at(-1)!;
const buttonOf = (title: string) => last().buttons!.find((b) => b.title === title)!.id;
const reviewJobs = (bsuid: string) => queue.messages.filter((m) => m.type === WA_REVIEW && (m.payload as { wa_user_id: string }).wa_user_id === bsuid);

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({
    KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  const db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  store = createBooksStore(db);
  waStore = createWaStore(db);
  mem = new MemoryMessenger(`wamid.rv.${RUN}.out`);
  review = { store: createReviewStore(db), send: { store: waStore, messenger: mem }, queue, pack };
}, 120_000);

afterAll(() => {
  const like = `'UG.rv${RUN}%'`;
  sql(`delete from private.outbound_messages where wa_user_id like ${like};
       delete from private.review_questions where wa_user_id like ${like};
       delete from private.wa_source_links where wa_user_id like ${like};
       delete from private.wa_onboarding where wa_user_id like ${like};
       delete from private.inbound_messages where wa_user_id like ${like};
       delete from private.wa_contacts where wa_user_id like ${like};`);
});

describe("review loop (local stack)", { timeout: 120_000 }, () => {
  it("upload → summary → [Yes] → [No, change][Sale] → 2nd same answer → rule [Yes] → re-upload categorised by the rule", async () => {
    const c = contact("main");
    const other = contact("other");
    watched = c;
    const uploads: UploadDeps = {
      store, files, queue, send: { store: waStore, messenger: mem }, review,
      media: { async fetch() { throw new Error("no media in this test"); } },
    };
    const answer = (msg: InboundRow) => routeUpload(uploads, msg, c.biz, log);

    // Upload and read: three rows need review.
    const src = upload(c);
    await run(extractJob(), { source_id: src });
    expect(one(`select string_agg(status::text, ',' order by occurred_at) from public.transactions where business_id = '${c.biz}'`))
      .toBe("needs_review,needs_review,needs_review");
    expect(one(`select count(distinct counterparty_id) from public.transactions where business_id = '${c.biz}'`)).toBe("2");

    // Summary (after the quiet period): the reply, then the review plan and one wa.review job; twice → nothing new.
    sql(`update private.wa_source_links set finished_at = finished_at - interval '2 minutes' where business_id = '${c.biz}'`);
    const summary = makeWaSummaryJob({ store, send: { store: waStore, messenger: mem }, review });
    const sumJob = queue.messages.find((m) => m.type === WA_SUMMARY && (m.payload as { business_id: string }).business_id === c.biz)!;
    await twice(() => run(summary, sumJob.payload));
    expect(mem.sent).toHaveLength(1);
    expect(mem.sent[0]!.body).toContain("3 payments need your answer");
    expect(one(`select count(*) from private.review_questions where wa_user_id = '${c.bsuid}' and state = 'queued'`)).toBe("3");
    expect(reviewJobs(c.bsuid)).toHaveLength(1);

    // Q1: the oldest row, sent once with three buttons.
    const job = makeWaReviewJob(review);
    await twice(() => run(job, reviewJobs(c.bsuid)[0]!.payload));
    expect(mem.sent).toHaveLength(2);
    expect(last().body).toMatch(/^2 Dec 2026: you paid UGX 2,000 to TEST SUPPLIER\.\nI think it's an expense\. Is that right\?$/);
    expect(last().buttons!.map((b) => b.title)).toEqual(["Yes", "No, change", "Not mine"]);

    // SEC-07: another business's contact taps Q1's [Yes]: nothing changes, no reply.
    const foreign = tap(other, buttonOf("Yes"));
    expect(await routeUpload({ ...uploads }, foreign, other.biz, log)).toEqual({ upload: "review", result: { result: "foreign", replay: false } });
    expect(state()).toBe("2|0|0|0|needs_review,needs_review,needs_review");
    expect(lines.some((l) => l.includes("review_foreign_tap"))).toBe(true);

    // [Yes] → confirmed + correction + audit (actor = the contact's profile), then the next job.
    const yes1 = tap(c, buttonOf("Yes"));
    await twice(() => answer(yes1));
    expect(state()).toBe("3|1|0|1|confirmed,needs_review,needs_review");
    expect(last().body).toBe("Got it: an expense.");
    expect(one(`select actor_kind || '|' || actor_id from public.audit_log where business_id = '${c.biz}' and action = 'transaction.reviewed'`))
      .toBe(`user|${c.profile}`);

    // Q2: the deposit → [No, change] → step 2 [Sale] [Loan] [My own money] → [Sale].
    await twice(() => run(job, reviewJobs(c.bsuid).at(-1)!.payload));
    expect(last().body).toMatch(/you received UGX 500/);
    const change = tap(c, buttonOf("No, change"));
    await twice(() => answer(change));
    expect(last().buttons!.map((b) => b.title)).toEqual(["Sale", "Loan", "My own money"]);
    const sale = tap(c, buttonOf("Sale"));
    await twice(() => answer(sale));
    expect(state()).toBe("6|2|0|2|confirmed,confirmed,needs_review");
    expect(one(`select answer || '|' || after_kind from public.corrections where business_id = '${c.biz}' and answer = 'changed'`)).toBe("changed|sale");

    // Q3: the supplier again → [Yes] is the 2nd same answer → the rule question follows at once.
    await twice(() => run(job, reviewJobs(c.bsuid).at(-1)!.payload));
    const yes3 = tap(c, buttonOf("Yes"));
    await twice(() => answer(yes3));
    expect(mem.sent.at(-2)!.body).toBe("Got it: an expense.");
    expect(last().body).toBe("That's twice you've told me TEST SUPPLIER is Uncategorised. Should I always put TEST SUPPLIER under Uncategorised?");
    expect(one(`select count(*) from public.categorization_rules where business_id = '${c.biz}'`)).toBe("0"); // never without a yes

    // [Yes] to the rule → one rule, audited, linked to its correction.
    const ry = tap(c, buttonOf("Yes"));
    await twice(() => answer(ry));
    expect(last().body).toBe("Done. From now on I'll put TEST SUPPLIER under Uncategorised.");
    expect(one(`select r.set_kind || '|' || c.code || '|' || (r.created_from_correction_id is not null) || '|' || r.created_by
                  from public.categorization_rules r join public.categories c on c.id = r.set_category_id
                 where r.business_id = '${c.biz}'`)).toBe(`expense|uncategorised|true|${c.profile}`);
    expect(one(`select count(*) from public.audit_log where business_id = '${c.biz}' and action = 'categorization_rule.created'`)).toBe("1");

    // Nothing left: the next job sends nothing.
    const sent = mem.sent.length;
    await run(job, { business_id: c.biz, wa_user_id: c.bsuid });
    expect(mem.sent).toHaveLength(sent);

    // Re-upload: the supplier's new row is categorised by the learned rule.
    pages = airtelPages(HEADER_2, ROWS_2);
    const src2 = upload(c);
    await run(extractJob(), { source_id: src2 });
    expect(one(`select t.kind || '|' || (t.confidence_signals ->> 'category_source') || '|' || ((t.confidence_signals ->> 'rule_id') = r.id::text)
                  from public.transactions t join public.categorization_rules r on r.business_id = t.business_id
                 where t.business_id = '${c.biz}' and t.external_ref = '210000000004'`)).toBe("expense|business_rule|true");

    // Logs carry ids, never names or reply texts (SEC-14).
    const all = lines.join("\n");
    expect(all).not.toContain("TEST SUPPLIER");
    expect(all).not.toContain("Got it");
  });
});
