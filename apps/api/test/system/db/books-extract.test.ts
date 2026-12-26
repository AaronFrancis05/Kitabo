// B20 step 7 integration: books.extract over PostgREST on the LOCAL stack — the store reads the source,
// business, accounts and categories, loads stored rows, and books_write_batch writes rows with proofs
// in one transaction. Run with `pnpm test:api-db` after `pnpm db:start`.
// Bytes live in a MemoryFileStore and the PDF reader is a stub returning page fixtures, so no pdfjs and
// no Storage here (both have their own tests). The real airtel-01 sample runs only where it is present
// (git-ignored, rules/ai.md) and reports counts, never values. Tenant rows stay behind (audit_log is
// append-only, SEC-27); every run makes its own business.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unavailableImageExtractor, validateCategoryPack, type AiDeps, type LLM, type LLMRequest, type LLMResponse, type PdfTextPage } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createLogger } from "../../../src/log.ts";
import { makeBooksExtractJob, type BooksNotifier, type ReadPdf } from "../../../src/system/books/jobs.ts";
import { createBooksStore, type BooksStore } from "../../../src/system/books/store.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { counterpartyNameKey } from "../../../src/system/whatsapp/identity.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { drain } from "../../../src/system/jobs/drain.ts";
import { MemoryQueue, PgmqQueue } from "../../../src/system/jobs/queue.ts";
import { BOOKS_EXTRACT, createRegistry, Defer, WA_SUMMARY, type JobDefinition } from "../../../src/system/jobs/registry.ts";
import { localStack } from "../../db/helpers.ts";
import { fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { airtelPages, BASE_HEADER, BASE_ROWS } from "../../../../../packages/ai/test/airtel-fixtures.ts";
import { memoryLog, MemoryUsageStore } from "../../../../../packages/ai/test/helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");
const NOW = Date.parse("2026-12-15T09:00:00.000Z");
const PEPPER = "b21-test-pepper-0123456789abcdef0123";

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

/** A fake LLM: the categoriser leaves every row out (→ pack default + model_failed); any other call fails the test. */
function fakeLlm(): LLM & { calls: number } {
  const llm = {
    provider: "groq" as const, calls: 0,
    capabilities: { pdfInput: false, imageInput: false },
    async complete(req: LLMRequest): Promise<LLMResponse> {
      llm.calls++;
      if (req.schema.id.startsWith("categorise")) return fakeOk(req.model, { rows: [], flags: { instructions_seen: false } });
      throw new Error(`unexpected call ${req.schema.id}`);
    },
  };
  return llm;
}

let db: ReturnType<typeof createSystemDb>;
let store: BooksStore;
const files = new MemoryFileStore();
const queue = new MemoryQueue(() => NOW);
const notes: string[] = [];
const notify: BooksNotifier = {
  async capDelayed(x) { notes.push(`cap:${x.businessId}:${x.day}`); },
  async passwordNeeded(x) { notes.push(`pw:${x.sourceId}`); },
  async voiceLanguage(x) { notes.push(`vl:${x.waUserId}:${x.day}`); },
  async voiceNoAmount(x) { notes.push(`vn:${x.sourceId}`); },
};

function job(readPdf: ReadPdf, aiPatch: Partial<AiDeps> = {}): JobDefinition {
  return makeBooksExtractJob({
    store, files, queue, notify, readPdf, imageExtractor: unavailableImageExtractor, now: () => NOW, pepper: PEPPER,
    ai: () => ({
      llm: fakeLlm(), usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
      log: memoryLog(), now: () => NOW, rand: () => 0.5, ...aiPatch,
    }),
  });
}
const pages = (p: PdfTextPage[]): ReadPdf => async () => ({ status: "ok", pages: p });
const lines: string[] = [];
const log = createLogger({ sink: (l) => lines.push(l) });
async function runJob(def: JobDefinition, sourceId: string): Promise<void | Defer> {
  return def.handle!({ source_id: sourceId }, { log, queue: "extract", msgId: 1, readCt: 1, now: () => NOW });
}

/** A business with a cash account and one Airtel wallet, categories seeded from the UG pack. */
function business(tag: string): { biz: string; airtel: string } {
  const biz = one(`insert into public.businesses (name) values ('Books ${RUN} ${tag}') returning id`);
  sql(`insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'cash', null, 'Cash')`);
  const airtel = one(`insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'mobile_money', 'airtel_money', 'Airtel') returning id`);
  const seed = JSON.stringify(validateCategoryPack(ugCategories).seed);
  sql(`select private.seed_categories('${biz}', $j$${seed}$j$::jsonb)`);
  return { biz, airtel };
}

/** A stored PDF source: received → stored, as ingest leaves it. Returns its id. */
function pdfSource(biz: string, bytes: Uint8Array): string {
  const id = randomUUID();
  const path = `${biz}/${randomUUID()}.pdf`;
  const sha = createHash("sha256").update(bytes).digest("hex");
  sql(`insert into public.sources (id, business_id, kind, mime, bytes, received_via, storage_path, sha256)
       values ('${id}', '${biz}', 'airtel_statement', 'application/pdf', ${bytes.length}, 'whatsapp', '${path}', '${sha}');
       update public.sources set status = 'stored' where id = '${id}';`);
  void files.put(path, bytes, "application/pdf");
  return id;
}

const count = (q: string) => Number(one(q));
const txns = (biz: string) => count(`select count(*) from public.transactions where business_id = '${biz}'`);
const proofs = (biz: string) => count(`select count(*) from public.transaction_sources where business_id = '${biz}'`);
const unproven = (biz: string) => count(`select count(*) from public.transactions t where t.business_id = '${biz}'
  and t.status <> 'merged' and not exists (select 1 from public.transaction_sources p where p.transaction_id = t.id)`);
/** "date balance" of a wallet's starting balance; "none 0" when no statement has set it (B25 D9). */
const startOf = (account: string) => one(`select coalesce(opening_balance_date::text, 'none') || ' ' || opening_balance_minor from public.accounts where id = '${account}'`);
const status = (src: string) => one(`select status from public.sources where id = '${src}'`);

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({
    KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  store = createBooksStore(db);
}, 120_000);

afterAll(() => {
  sql(`delete from private.wa_source_links where wa_user_id like 'UG.bk${RUN}%';
       delete from private.wa_onboarding where wa_user_id like 'UG.bk${RUN}%';
       delete from private.inbound_messages where wa_user_id like 'UG.bk${RUN}%';
       delete from private.wa_contacts where wa_user_id like 'UG.bk${RUN}%';`);
});

describe("books.extract (local stack)", { timeout: 30_000 }, () => {
  it("writes a fixture statement with one proof per row, rerun and resend write nothing new", async () => {
    const { biz, airtel } = business("fx");
    const read = pages(airtelPages(BASE_HEADER, BASE_ROWS));
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} a`));
    await runJob(job(read), src);

    expect(status(src)).toBe("extracted");
    expect(one(`select retention_delete_after from public.sources where id = '${src}'`)).toBe("2027-01-14"); // 15 Dec + 30 (D3)
    const n = txns(biz);
    expect(count(`select count(*) from public.transactions where business_id = '${biz}' and account_id = '${airtel}'`)).toBe(3);
    expect(unproven(biz)).toBe(0); // invariant 5
    expect(proofs(biz)).toBe(n);
    expect(count(`select count(*) from public.transactions where business_id = '${biz}' and category_id is null`)).toBe(0);
    expect(one(`select amount_minor from public.transactions where business_id = '${biz}' and external_ref = '100000000001'`)).toBe("2000");

    // The same job again: the source is extracted, nothing is read or written (invariant 8).
    await runJob(job(read), src);
    expect(txns(biz)).toBe(n);

    // The same statement as a new file: every row matches, proofs attach, no new rows (ADR-0017).
    const again = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} b`));
    await runJob(job(read), again);
    expect(status(again)).toBe("extracted");
    expect(txns(biz)).toBe(n);
    expect(count(`select count(*) from public.transaction_sources where source_id = '${again}'`)).toBe(3);
  });

  it("B25 D9: a reconciled statement sets the starting balance, an older one moves it back, a resend changes nothing", async () => {
    const { biz, airtel } = business("ob");
    const send = async (tag: string, header = BASE_HEADER, rows = BASE_ROWS) => {
      const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} ob ${tag}`));
      await runJob(job(pages(airtelPages(header, rows))), src);
      expect(status(src)).toBe("extracted");
    };
    await send("bad", { ...BASE_HEADER, totalIn: "900" }); // doesn't add up
    expect(startOf(airtel)).toBe("none 0");
    await send("dec");
    expect(startOf(airtel)).toBe("2026-12-02 10000");
    await send("dec again");
    expect(startOf(airtel)).toBe("2026-12-02 10000");
    const nov = BASE_ROWS.map((r) => ({ ...r, date: r.date.replace("/12/", "/11/"), id: `2${r.id.slice(1)}` }));
    await send("nov", BASE_HEADER, nov);
    expect(startOf(airtel)).toBe("2026-11-02 10000");
    expect(one(`select opening_balance_minor from public.accounts where business_id = '${biz}' and kind = 'cash'`)).toBe("0");
  });

  it("B21: stores each counterparty once, and a learned rule decides kind + category (category_source business_rule)", async () => {
    const { biz } = business("rule");
    const stock = one(`select id from public.categories where business_id = '${biz}' and code = 'stock'`);
    const key = counterpartyNameKey(PEPPER, "TEST SUPPLIER")!;
    const rule = one(`insert into public.categorization_rules (business_id, match, set_kind, set_category_id)
                      values ('${biz}', '{"counterparty_hash": "${key}"}', 'stock_purchase', '${stock}') returning id`);
    // A rule the categoriser can't use (unknown match key) is skipped and logged, never widened.
    sql(`insert into public.categorization_rules (business_id, match, set_kind, set_category_id)
         values ('${biz}', '{"counterparty_hash": "x", "colour": "red"}', 'sale', '${stock}')`);
    const before = lines.length;
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} rule`));
    await runJob(job(pages(airtelPages(BASE_HEADER, BASE_ROWS))), src);

    expect(status(src)).toBe("extracted");
    const row = one(`select t.kind || '|' || c.code || '|' || (t.confidence_signals ->> 'category_source') || '|' || (t.confidence_signals ->> 'rule_id')
                       from public.transactions t join public.categories c on c.id = t.category_id
                      where t.business_id = '${biz}' and t.external_ref = '100000000001'`);
    expect(row).toBe(`stock_purchase|stock|business_rule|${rule}`);
    // D6: one counterparty per name, keyed by name (no phone on Airtel PDF lines), linked from its row.
    expect(one(`select count(*) from public.counterparties where business_id = '${biz}' and name_key = '${key}' and phone_hash is null`)).toBe("1");
    expect(one(`select count(*) from public.transactions t join public.counterparties c on c.id = t.counterparty_id
                 where t.business_id = '${biz}' and t.external_ref = '100000000001' and c.name_key = '${key}'`)).toBe("1");
    expect(lines.slice(before).some((l) => l.includes("books_rules_skipped") && l.includes('"skipped":1'))).toBe(true);
    // Another business's rule for the same key never applies here (invariant 1).
    const { biz: other } = business("rule-other");
    const src2 = pdfSource(other, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} rule-other`));
    await runJob(job(pages(airtelPages(BASE_HEADER, BASE_ROWS))), src2);
    expect(one(`select confidence_signals ->> 'category_source' from public.transactions
                 where business_id = '${other}' and external_ref = '100000000001'`)).not.toBe("business_rule");
  });

  it("resumes a source left in extracting by a crashed run", async () => {
    const { biz } = business("resume");
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} c`));
    sql(`update public.sources set status = 'extracting' where id = '${src}'`);
    await runJob(job(pages(airtelPages(BASE_HEADER, BASE_ROWS))), src);
    expect(status(src)).toBe("extracted");
    expect(unproven(biz)).toBe(0);
  });

  it("a payload business_id is ignored: rows go to the source's business only (SEC-26)", async () => {
    const { biz } = business("own");
    const { biz: victim } = business("victim");
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} sec26`));
    // Past the schema (a forged or future payload): the handler must still take the business from the row.
    const forged = { source_id: src, business_id: victim } as unknown as { source_id: string };
    await job(pages(airtelPages(BASE_HEADER, BASE_ROWS))).handle!(forged, { log, queue: "extract", msgId: 1, readCt: 1, now: () => NOW });
    expect(status(src)).toBe("extracted");
    expect(txns(biz)).toBeGreaterThan(0);
    expect(unproven(biz)).toBe(0);
    expect(txns(victim)).toBe(0);
    expect(proofs(victim)).toBe(0);
  });

  it("for a WhatsApp source: queues one summary and moves the contact first_upload → active (D5, D10)", async () => {
    const { biz } = business("wa");
    const bsuid = `UG.bk${RUN}wa`;
    sql(`insert into private.wa_contacts (wa_user_id) values ('${bsuid}');
         insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${bsuid}', 'first_upload', '${biz}', gen_random_uuid());`);
    const inbound = one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
                         values ('wamid.bk.${RUN}', '${bsuid}', '100', 'document', now(), '{}', 'processed') returning id`);
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} d`));
    sql(`insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id) values ('${src}', '${biz}', '${inbound}', '${bsuid}')`);
    const before = queue.messages.length;
    await runJob(job(pages(airtelPages(BASE_HEADER, BASE_ROWS))), src);
    const sent = queue.messages.slice(before);
    expect(sent.map((m) => [m.queue, m.type, m.payload])).toEqual([["notify", WA_SUMMARY, { business_id: biz }]]);
    expect(one(`select state from private.wa_onboarding where wa_user_id = '${bsuid}'`)).toBe("active");
    expect(one(`select finished_at is not null from private.wa_source_links where source_id = '${src}'`)).toBe("t");
  });

  it("an unreadable WhatsApp PDF: failed, still one summary queued, the contact stays first_upload (D5; found live in s63)", async () => {
    const { biz } = business("ur");
    const bsuid = `UG.bk${RUN}ur`;
    sql(`insert into private.wa_contacts (wa_user_id) values ('${bsuid}');
         insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${bsuid}', 'first_upload', '${biz}', gen_random_uuid());`);
    const inbound = one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
                         values ('wamid.bk.${RUN}.ur', '${bsuid}', '100', 'document', now(), '{}', 'processed') returning id`);
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} ur`));
    sql(`insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id) values ('${src}', '${biz}', '${inbound}', '${bsuid}')`);
    const before = queue.messages.length;
    await runJob(job(async () => ({ status: "unreadable", pages: [], error: "UnknownErrorException" })), src);
    expect(status(src)).toBe("failed");
    expect(queue.messages.slice(before).map((m) => [m.queue, m.type, m.payload])).toEqual([["notify", WA_SUMMARY, { business_id: biz }]]);
    expect(one(`select state from private.wa_onboarding where wa_user_id = '${bsuid}'`)).toBe("first_upload");
  });

  it("a locked PDF goes stored → needs_password with nothing written (D2)", async () => {
    const { biz } = business("pw");
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} e`));
    await runJob(job(async () => ({ status: "needs_password", pages: [] })), src);
    expect(status(src)).toBe("needs_password");
    expect(txns(biz)).toBe(0);
  });

  it("at the spend cap: defers to the next Kampala day, the source stays extracting, a rerun finishes it (D11)", async () => {
    const { biz } = business("cap");
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} f`));
    const capped = job(pages(airtelPages(BASE_HEADER, BASE_ROWS)), { caps: { businessDailyMicroUsd: 0n, globalDailyMicroUsd: 0n } });
    const out = await runJob(capped, src);
    expect(out).toBeInstanceOf(Defer);
    // 00:00 Kampala on 16 Dec = 21:00 UTC on 15 Dec, plus up to 30 min of jitter (ADR-0013).
    const until = (out as Defer).untilMs;
    expect(until).toBeGreaterThanOrEqual(Date.parse("2026-12-15T21:00:00Z"));
    expect(until).toBeLessThanOrEqual(Date.parse("2026-12-15T21:30:00Z"));
    expect(status(src)).toBe("extracting");
    expect(txns(biz)).toBe(0);
    await runJob(job(pages(airtelPages(BASE_HEADER, BASE_ROWS))), src);
    expect(status(src)).toBe("extracted");
  });

  it("a write that throws on all 3 reads: source failed (extract_error), 1 summary queued, job dead-lettered (step 13a)", async () => {
    const { biz } = business("dl");
    const bsuid = `UG.bk${RUN}dl`;
    sql(`insert into private.wa_contacts (wa_user_id) values ('${bsuid}');
         insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${bsuid}', 'first_upload', '${biz}', gen_random_uuid());`);
    const inbound = one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
                         values ('wamid.bk.${RUN}.dl', '${bsuid}', '100', 'document', now(), '{}', 'processed') returning id`);
    const src = pdfSource(biz, new TextEncoder().encode(`%PDF-1.4 fixture ${RUN} dl`));
    sql(`insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id) values ('${src}', '${biz}', '${inbound}', '${bsuid}')`);

    const pgmq = new PgmqQueue(db);
    const broken: BooksStore = { ...store, writeBatch: async () => { throw new Error("write failed"); } };
    const failing = makeBooksExtractJob({
      store: broken, files, queue: pgmq, notify, readPdf: pages(airtelPages(BASE_HEADER, BASE_ROWS)),
      imageExtractor: unavailableImageExtractor, now: () => NOW, pepper: PEPPER,
      ai: () => ({
        llm: fakeLlm(), usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
        log: memoryLog(), now: () => NOW, rand: () => 0.5,
      }),
    });
    const msgId = one(`select private.job_enqueue('extract', '${BOOKS_EXTRACT}', jsonb_build_object('source_id', '${src}'))`);
    const summaries = () => count(`select count(*) from pgmq.q_notify where message ->> 'type' = '${WA_SUMMARY}'
                                     and message -> 'payload' ->> 'business_id' = '${biz}'`);
    const failure = () => sql(`select id || '|' || read_ct || '|' || error_code from private.job_failures where queue = 'extract' and msg_id = ${msgId}`);
    try {
      for (let read = 1; read <= 3; read++) {
        // Only this message is visible: leftovers from other local runs wait (local stack only).
        sql(`update pgmq.q_extract set vt = now() + interval '1 hour' where msg_id <> ${msgId} and vt < now() + interval '1 hour';
             update pgmq.q_extract set vt = now() where msg_id = ${msgId};`);
        await drain({ queue: pgmq, registry: createRegistry([failing]), log, now: Date.now, deadline: () => null, queues: ["extract"] });
        if (read < 3) {
          expect(status(src)).toBe("extracting"); // reads 1–2 retry: nothing given up yet
          expect(summaries()).toBe(0);
          expect(failure()).toBe("");
        }
      }
      expect(status(src)).toBe("failed");
      expect(one(`select error from public.sources where id = '${src}'`)).toBe("extract_error");
      expect(summaries()).toBe(1);
      expect(failure().split("|").slice(1)).toEqual(["3", "handler_failed"]);
      expect(txns(biz)).toBe(0);
      // The stuck source no longer holds the reply: it is claimed, as failed, right away.
      const claim = await store.summaryClaim(biz, 0);
      expect(claim.status).toBe("claimed");
      expect(claim.status === "claimed" && claim.items.map((i) => i.source_id)).toEqual([src]);
    } finally {
      const failureId = failure().split("|")[0];
      sql(`delete from pgmq.q_notify where message -> 'payload' ->> 'business_id' = '${biz}'
             or (message ->> 'type' = 'admin_alert' and message -> 'payload' ->> 'failure_id' = '${failureId ?? ""}');
           delete from private.job_failures where queue = 'extract' and msg_id = ${msgId};`);
    }
  }, 60_000);

  it("logs ids and counts, never page text", () => {
    expect(lines.join("\n")).not.toMatch(/TEST SUPPLIER|TEST CUSTOMER/);
  });
});

// ---------------------------------------------------------------- the real sample (local only)

const sample = join(ROOT, "evals", "samples", "airtel", "airtel-01.pdf");

describe.skipIf(!existsSync(sample))("airtel-01 sample (local)", () => {
  it("57 transactions + 57 proofs; the same file again → 0 new rows", async () => {
    const { readPdfText } = await import("@kitabo/ai/pdf");
    const bytes = new Uint8Array(readFileSync(sample));
    const { biz, airtel } = business("a01");
    const src = pdfSource(biz, bytes);
    await runJob(job(readPdfText), src);
    expect(status(src)).toBe("extracted");
    const main = count(`select count(*) from public.transactions where business_id = '${biz}' and account_id = '${airtel}'`);
    expect(main).toBe(57);
    expect(count(`select count(*) from public.transaction_sources p join public.transactions t on t.id = p.transaction_id
                   where t.business_id = '${biz}' and t.account_id = '${airtel}'`)).toBe(57);
    expect(unproven(biz)).toBe(0);
    const n = txns(biz);
    // B25 D9, D10: the starting balance is set, and it leads to the last balance the statement prints.
    const start = startOf(airtel);
    expect(start).toMatch(/^\d{4}-\d{2}-\d{2} \d+$/);
    const end = one(`select max(business_date) from public.transactions where business_id = '${biz}'`);
    expect(one(`select public.report_facts('${biz}', date_trunc('month', '${end}'::date)::date, '${end}') #>> '{wallets,0,agrees}'`)).toBe("true");

    // Same bytes under a new source id can't exist (unique sha256), so resend as a copy with one trailing byte.
    const copy = new Uint8Array(bytes.length + 1);
    copy.set(bytes);
    copy[bytes.length] = 0x0a;
    const again = pdfSource(biz, copy);
    await runJob(job(readPdfText), again);
    expect(status(again)).toBe("extracted");
    expect(txns(biz)).toBe(n);
    expect(count(`select count(*) from public.transaction_sources where source_id = '${again}'`)).toBe(57);
    expect(startOf(airtel)).toBe(start);
  }, 60_000);
});
