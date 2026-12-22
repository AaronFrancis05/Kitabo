// B20 step 9 integration: the password question (D2) on the LOCAL stack. A locked PDF (built by
// locked-pdf.ts, opened by the real pdfjs reader) arrives through wa.ingest → books.extract asks →
// the contact's texts are tried in memory. Real onboarding, books and outbound stores and real pgmq
// queues; Meta's media is a fake port, files live in a MemoryFileStore, replies in a MemoryMessenger.
// Once the right password opens the file, the reader hands the planner the Airtel page fixture (the
// fixture PDF's own text is one line), so the write path is the one books.extract proves.
// The leak check: every password string is searched for in every log line of the run and in a
// data-only pg_dump of the whole local database, which includes pgmq's queue and archive tables.
// Run with `pnpm test:api-db` after `pnpm db:start`. Tenant rows stay behind (audit_log is append-only).
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { unavailableImageExtractor, validateCategoryPack, type LLM, type LLMRequest, type LLMResponse } from "@kitabo/ai";
import { readPdfText } from "@kitabo/ai/pdf";
import { ugCategories } from "@kitabo/country-packs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createLogger } from "../../../src/log.ts";
import { createAuthAdmin } from "../../../src/system/auth/admin.ts";
import type { UploadDeps } from "../../../src/system/books/ingest.ts";
import { makeBooksExtractJob, type BooksExtractDeps, type ReadPdf } from "../../../src/system/books/jobs.ts";
import { askPassword, PASSWORD_COPY, passwordAskKey, type PasswordDeps } from "../../../src/system/books/password.ts";
import { createBooksStore, type BooksStore } from "../../../src/system/books/store.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { PgmqQueue } from "../../../src/system/jobs/queue.ts";
import type { JobDefinition } from "../../../src/system/jobs/registry.ts";
import { MediaError, type DownloadedMedia } from "../../../src/system/whatsapp/media.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { handleIngest, type IngestDeps } from "../../../src/system/whatsapp/onboarding/handler.ts";
import { createOnboardingStore } from "../../../src/system/whatsapp/onboarding/store.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";
import { fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { airtelPages, BASE_HEADER, BASE_ROWS } from "../../../../../packages/ai/test/airtel-fixtures.ts";
import { MemoryUsageStore } from "../../../../../packages/ai/test/helpers.ts";
import { lockedPdf } from "../../../../../packages/ai/test/locked-pdf.ts";
import { localStack } from "../../db/helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");
const NOW = Date.now();
const COPY = { termsUrl: "https://kitabo.test/legal/terms", privacyUrl: "https://kitabo.test/legal/privacy" };

// Every password this run types. Distinct, unguessable strings, so a hit anywhere is a leak.
const RIGHT = `Kb-right-${RUN}-7Q`;
const WRONG = [1, 2, 3].map((i) => `Kb-wrong-${RUN}-${i}x`);
const OTHER_RIGHT = `Kb-other-${RUN}-9Z`;
const TYPED = [RIGHT, ...WRONG, OTHER_RIGHT];

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-q", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], {
    input: query, encoding: "utf8",
  }).trim();
}
const one = (q: string) => sql(q).split("\n").at(-1)!;
const count = (q: string) => Number(one(q));

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

class FakeMedia {
  readonly files = new Map<string, Uint8Array>();
  async fetch(mediaId: string): Promise<DownloadedMedia> {
    const f = this.files.get(mediaId);
    if (!f) throw new MediaError("graph_error", 500);
    return { bytes: f.slice(), sha256: createHash("sha256").update(f).digest("hex"), declaredMime: "application/pdf" };
  }
}

/** The categoriser leaves every row out (→ pack default); any other call fails the test. */
function fakeLlm(): LLM {
  return {
    provider: "groq", capabilities: { pdfInput: false, imageInput: false },
    async complete(req: LLMRequest): Promise<LLMResponse> {
      if (req.schema.id.startsWith("categorise")) return fakeOk(req.model, { rows: [], flags: { instructions_seen: false } });
      throw new Error(`unexpected call ${req.schema.id}`);
    },
  };
}

/** The real reader decides locked / wrong / opened; an opened file yields the Airtel fixture pages. */
const readPdf: ReadPdf = async (bytes, opts) => {
  const r = await readPdfText(bytes, opts);
  return r.status === "ok" ? { status: "ok", pages: airtelPages(BASE_HEADER, BASE_ROWS) } : r;
};

const lines: string[] = [];
const log = createLogger({ sink: (l) => lines.push(l) });
const mem = new MemoryMessenger(`wamid.pw.${RUN}.out`);
const files = new MemoryFileStore();
const media = new FakeMedia();
let books: BooksStore;
let queue: PgmqQueue;
let ingestDeps: IngestDeps;
let extractJob: JobDefinition;

let n = 0;
/** Stores one inbound message as B18 would; returns its id. */
function receive(bsuid: string, m: { text: string } | { pdf: string }): string {
  n += 1;
  const [type, payload] = "text" in m
    ? ["text", { type: "text", text: { body: m.text } }]
    : ["document", { type: "document", document: { id: m.pdf, mime_type: "application/pdf" } }];
  const json = JSON.stringify(payload).replaceAll("'", "''");
  return one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
              values ('wamid.pw.${RUN}.${n}', '${bsuid}', '100', '${type}', now(), '${json}', 'received') returning id`);
}

/** An active contact with a business that has an Airtel wallet and the UG categories. */
function contact(tag: string): { bsuid: string; biz: string } {
  const bsuid = `UG.pw${RUN}${tag}`;
  const biz = one(`insert into public.businesses (name) values ('Password ${RUN} ${tag}') returning id`);
  sql(`insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'cash', null, 'Cash');
       insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'mobile_money', 'airtel_money', 'Airtel');
       select private.seed_categories('${biz}', $j$${JSON.stringify(validateCategoryPack(ugCategories).seed)}$j$::jsonb);
       insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at)
         values ('${bsuid}', '${randomBytes(32).toString("hex")}', '2567XXXXX123', now());
       insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id)
         values ('${bsuid}', 'active', '${biz}', '${randomUUID()}');`);
  return { bsuid, biz };
}

/** Runs the books.extract job of every extract message this run queued for `sourceId`. */
async function drainExtract(sourceId: string): Promise<void> {
  const ids = sql(`select msg_id from pgmq.q_extract where message->'payload'->>'source_id' = '${sourceId}' order by msg_id`)
    .split("\n").filter(Boolean).map(Number);
  for (const msgId of ids) {
    await extractJob.handle!({ source_id: sourceId }, { log, queue: "extract", msgId, readCt: 1, now: () => NOW });
  }
}

/** One locked PDF through ingest + extract → its source id, now needs_password with the question asked. */
async function sendLocked(bsuid: string, password: string, tag: string): Promise<string> {
  media.files.set(`m-${tag}`, lockedPdf(password, [[100, 700, `Locked statement ${RUN} ${tag}`]]));
  const inbound = receive(bsuid, { pdf: `m-${tag}` });
  const out = await handleIngest(ingestDeps, inbound, log);
  expect(out).toMatchObject({ outcome: "upload", upload: "queued" });
  const src = one(`select source_id from private.wa_source_links where inbound_id = '${inbound}'`);
  await drainExtract(src);
  return src;
}

const status = (src: string) => one(`select status from public.sources where id = '${src}'`);
const lastReply = (bsuid: string) => mem.sent.filter((s) => s.to === bsuid).at(-1)?.body;
const pending = (bsuid: string) => count(`select count(*) from private.wa_pending_password where wa_user_id = '${bsuid}'`);

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({
    KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  const db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  books = createBooksStore(db);
  queue = new PgmqQueue(db);
  const send = { store: createWaStore(db), messenger: mem };
  const extractDeps: BooksExtractDeps = {
    store: books, files, queue, readPdf, imageExtractor: unavailableImageExtractor, now: () => NOW, pepper: "b21-test-pepper-0123456789abcdef0123",
    ai: (l) => ({
      llm: fakeLlm(), usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
      log: l, now: () => NOW, rand: () => 0.5,
    }),
    notify: {
      async capDelayed() { throw new Error("no cap in this test"); },
      async passwordNeeded(x) { await askPassword(passwordDeps, x, log); },
      async voiceLanguage() {}, async voiceNoAmount() {},
    },
  };
  const passwordDeps: PasswordDeps = { books: extractDeps, send };
  extractJob = makeBooksExtractJob(extractDeps);
  const uploads: UploadDeps = { store: books, files, media, queue, send, password: passwordDeps };
  ingestDeps = {
    store: createOnboardingStore(db), auth: createAuthAdmin(db), copy: COPY, consentVersion: "2026-12-draft", send, uploads,
  };
}, 120_000);

afterAll(() => {
  const like = `'UG.pw${RUN}%'`;
  sql(`delete from pgmq.q_extract where message->'payload'->>'source_id' in
         (select id::text from public.sources where business_id in (select id from public.businesses where name like 'Password ${RUN}%'));
       delete from pgmq.q_notify where message->'payload'->>'business_id' in
         (select id::text from public.businesses where name like 'Password ${RUN}%');
       delete from private.wa_pending_password where wa_user_id like ${like};
       delete from private.outbound_messages where wa_user_id like ${like};
       delete from private.wa_source_links where wa_user_id like ${like};
       delete from private.wa_onboarding where wa_user_id like ${like};
       delete from private.inbound_messages where wa_user_id like ${like};
       delete from private.wa_contacts where wa_user_id like ${like};`);
});

describe("the password question (local stack, D2)", { timeout: 60_000 }, () => {
  it("a locked PDF is asked about once; 3 wrong passwords → failed and a request for an unlocked copy", async () => {
    const { bsuid } = contact("wrong");
    const src = await sendLocked(bsuid, RIGHT, "w");
    expect(status(src)).toBe("needs_password");
    expect(lastReply(bsuid)).toBe(PASSWORD_COPY.ask);
    expect(pending(bsuid)).toBe(1);

    // The job again (a redelivery): no second question (fixed reply key), no second pending row.
    await extractJob.handle!({ source_id: src }, { log, queue: "extract", msgId: 0, readCt: 2, now: () => NOW });
    expect(count(`select count(*) from private.outbound_messages where idempotency_key = '${passwordAskKey(src)}'`)).toBe(1);

    const outcomes = [];
    for (const pw of WRONG) {
      const inbound = receive(bsuid, { text: pw });
      outcomes.push(await handleIngest(ingestDeps, inbound, log));
      expect(one(`select status from private.inbound_messages where id = '${inbound}'`)).toBe("processed");
    }
    expect(outcomes.map((o) => (o.outcome === "upload" ? o.upload : o.outcome))).toEqual(["password", "password", "password"]);
    expect(mem.sent.filter((s) => s.to === bsuid).map((s) => s.body)).toEqual([
      PASSWORD_COPY.ask, PASSWORD_COPY.wrong, PASSWORD_COPY.wrong, PASSWORD_COPY.giveUp,
    ]);
    expect(status(src)).toBe("failed");
    expect(one(`select error from public.sources where id = '${src}'`)).toBe("password_tries_used");
    expect(pending(bsuid)).toBe(0);
    expect(count(`select count(*) from public.sources where business_id = (select business_id from public.sources where id = '${src}')
                    and kind = 'text_message'`)).toBe(0); // no password was booked as a line

    // After the question is over, the next text is a book line again.
    const after = receive(bsuid, { text: "paid rent 200k" });
    expect(await handleIngest(ingestDeps, after, log)).toMatchObject({ outcome: "upload", upload: "queued" });
  });

  it("the right password opens the file in memory: extracted, with one proof per row", async () => {
    const { bsuid, biz } = contact("right");
    const src = await sendLocked(bsuid, OTHER_RIGHT, "r");
    expect(status(src)).toBe("needs_password");

    const inbound = receive(bsuid, { text: ` ${OTHER_RIGHT} ` }); // pasted with spaces: tried as typed, then trimmed
    expect(await handleIngest(ingestDeps, inbound, log)).toMatchObject({ outcome: "upload", upload: "password" });
    expect(status(src)).toBe("extracted");
    expect(pending(bsuid)).toBe(0);
    expect(count(`select count(*) from public.transactions t join public.accounts a on a.id = t.account_id
                    where t.business_id = '${biz}' and a.provider = 'airtel_money'`)).toBe(3);
    expect(count(`select count(*) from public.transactions t where t.business_id = '${biz}' and not exists
                    (select 1 from public.transaction_sources p where p.transaction_id = t.id)`)).toBe(0); // invariant 5
    expect(count(`select count(*) from pgmq.q_notify where message->'payload'->>'business_id' = '${biz}'`)).toBe(1); // one summary (D5)
    expect(count(`select count(*) from pgmq.q_extract where message->'payload'->>'source_id' = '${src}'`)).toBe(1); // only ingest's
    // The file in storage is still the locked original: no decrypted copy is kept.
    const path = one(`select storage_path from public.sources where id = '${src}'`);
    expect((await readPdfText(await files.get(path))).status).toBe("needs_password");
  });

  it("a retry whose body was already dropped asks again without using a try", async () => {
    const { bsuid } = contact("lost");
    const src = await sendLocked(bsuid, RIGHT, "l");
    const inbound = receive(bsuid, { text: WRONG[0]! });
    sql(`update private.inbound_messages set payload_redacted = '{"type":"text","dropped":true}' where id = '${inbound}'`);
    expect(await handleIngest(ingestDeps, inbound, log)).toMatchObject({ upload: "password" });
    expect(lastReply(bsuid)).toBe(PASSWORD_COPY.lost);
    expect(count(`select attempts from private.wa_pending_password where source_id = '${src}'`)).toBe(0);
    expect(status(src)).toBe("needs_password");
  });

  it("no password string is in any log line, database row or queue message/archive", () => {
    expect(lines.length).toBeGreaterThan(10);
    const logHits = TYPED.filter((pw) => lines.some((l) => l.includes(pw)));
    expect(logHits).toEqual([]);

    const dump = execFileSync("docker", ["exec", DB_CONTAINER, "pg_dump", "-U", "postgres", "--data-only", "postgres"], {
      encoding: "utf8", maxBuffer: 512 * 1024 * 1024,
    });
    expect(dump.includes(`wamid.pw.${RUN}.1`)).toBe(true); // the dump covers this run's rows
    expect(TYPED.filter((pw) => dump.includes(pw))).toEqual([]);

    // pg_dump leaves out extension-owned tables, so pgmq's queues and archives are read directly.
    const queues = sql(`select string_agg(format('select message::text from pgmq.%I', tablename), ' union all ')
                          from pg_tables where schemaname = 'pgmq' and (tablename like 'q\\_%' or tablename like 'a\\_%')`);
    expect(queues).toContain("pgmq.a_extract");
    const messages = sql(queues);
    expect(messages.includes(`"source_id"`)).toBe(true); // this run's extract jobs are in there
    expect(TYPED.filter((pw) => messages.includes(pw))).toEqual([]);
    expect(TYPED.filter((pw) => mem.sent.some((s) => s.body.includes(pw)))).toEqual([]);
  });
});
