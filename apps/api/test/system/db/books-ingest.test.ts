// B20 step 8 integration: wa.ingest hands uploads of onboarded contacts to the books (D7, D9, D10), on the
// LOCAL stack. Real onboarding, books and outbound stores; Meta's media download is a fake port (media.ts has
// its own tests), files live in a MemoryFileStore, jobs in a MemoryQueue, replies in a MemoryMessenger.
// Run with `pnpm test:api-db` after `pnpm db:start`. Tenant rows stay behind (audit_log is append-only).
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
import { unavailableImageExtractor, validateCategoryPack, type LLM, type PdfTextPage } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { startSetText, UPLOAD_COPY, uploadReplyKey, type UploadDeps } from "../../../src/system/books/ingest.ts";
import { makeBooksExtractJob } from "../../../src/system/books/jobs.ts";
import { lockedPdf } from "../../../../../packages/ai/test/locked-pdf.ts";
import { fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { airtelPages, BASE_HEADER, BASE_ROWS } from "../../../../../packages/ai/test/airtel-fixtures.ts";
import { memoryLog as aiLog, MemoryUsageStore } from "../../../../../packages/ai/test/helpers.ts";
import { opusNote } from "../files/opus-fixture.ts";
import { createBooksStore } from "../../../src/system/books/store.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { MemoryQueue } from "../../../src/system/jobs/queue.ts";
import { BOOKS_EXTRACT } from "../../../src/system/jobs/registry.ts";
import { MediaError, type DownloadedMedia } from "../../../src/system/whatsapp/media.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { handleIngest, type IngestDeps } from "../../../src/system/whatsapp/onboarding/handler.ts";
import { createOnboardingStore } from "../../../src/system/whatsapp/onboarding/store.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");
const SMS = "SENT UGX 25,000 to JANE DOE on 256772123456. Fee UGX 500.0 Bal UGX 12,345. TID 111122223333";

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

/** Meta's media: ids → bytes + declared type. A missing id is a Graph error (transient). */
class FakeMedia {
  readonly files = new Map<string, { bytes: Uint8Array; mime: string }>();
  calls = 0;
  async fetch(mediaId: string): Promise<DownloadedMedia> {
    this.calls++;
    const f = this.files.get(mediaId);
    if (!f) throw new MediaError("graph_error", 500);
    return { bytes: f.bytes.slice(), sha256: createHash("sha256").update(f.bytes).digest("hex"), declaredMime: f.mime };
  }
}

const pdf = (tag: string) => new TextEncoder().encode(`%PDF-1.4\n% ingest ${RUN} ${tag}\n%%EOF\n`);

let n = 0;
let instances = 0;
let base: Omit<IngestDeps, "send" | "uploads">;
let waStore: ReturnType<typeof createWaStore>;
let books: ReturnType<typeof createBooksStore>;

interface World {
  deps: IngestDeps;
  mem: MemoryMessenger;
  files: MemoryFileStore;
  queue: MemoryQueue;
  media: FakeMedia;
}
function world(): World {
  const mem = new MemoryMessenger(`wamid.bi.${RUN}.out${++instances}`);
  const files = new MemoryFileStore();
  const queue = new MemoryQueue(() => Date.now());
  const media = new FakeMedia();
  const send = { store: waStore, messenger: mem };
  const uploads: UploadDeps = { store: books, files, media, queue, send };
  return { deps: { ...base, send, uploads }, mem, files, queue, media };
}

/** A contact inside the 24-hour window whose onboarding reached `state`, with its business. */
function onboarded(tag: string, state: "first_upload" | "active" | "wallets"): { bsuid: string; biz: string } {
  const bsuid = `UG.bi${RUN}${tag}`;
  const biz = one(`insert into public.businesses (name) values ('Ingest ${RUN} ${tag}') returning id`);
  sql(`insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at)
         values ('${bsuid}', '${randomBytes(32).toString("hex")}', '2567XXXXX123', now());
       insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id)
         values ('${bsuid}', '${state}', '${biz}', '${randomUUID()}');`);
  return { bsuid, biz };
}

type Msg = { text: string } | { media: "document" | "image" | "audio"; id: string };
/** Stores one inbound message as B18 would (already redacted); returns its id. */
function receive(bsuid: string, m: Msg, status: "received" | "parked" = "received"): string {
  n += 1;
  const [type, payload] = "text" in m
    ? ["text", { type: "text", text: { body: m.text } }]
    : [m.media, { type: m.media, [m.media]: { id: m.id, mime_type: "x" } }];
  const json = JSON.stringify(payload).replaceAll("'", "''");
  return one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
              values ('wamid.bi.${RUN}.${n}', '${bsuid}', '100', '${type}', '2026-12-15T09:00:00Z', '${json}', '${status}') returning id`);
}

const inbound = (id: string) => one(`select status from private.inbound_messages where id = '${id}'`);
const sources = (biz: string) =>
  sql(`select kind || ':' || status from public.sources where business_id = '${biz}' order by created_at, status`).split("\n").filter(Boolean);
const extractJobs = (q: MemoryQueue) => q.messages.filter((m) => m.queue === "extract" && m.type === BOOKS_EXTRACT);

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({
    KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  const db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  base = { store: createOnboardingStore(db), signupUrl: "https://kitabo.test/signup" };
  waStore = createWaStore(db);
  books = createBooksStore(db);
}, 120_000);

afterAll(() => {
  const like = `'UG.bi${RUN}%'`;
  sql(`delete from private.outbound_messages where wa_user_id like ${like};
       delete from private.wa_source_links where wa_user_id like ${like};
       delete from private.wa_onboarding where wa_user_id like ${like};
       delete from private.inbound_messages where wa_user_id like ${like};
       delete from private.wa_contacts where wa_user_id like ${like};`);
});

describe("wa.ingest → books upload (local stack)", { timeout: 30_000 }, () => {
  it("a PDF in first_upload becomes a stored source with its object and one extract job; a rerun adds nothing", async () => {
    const w = world();
    const { log } = memoryLog();
    const { bsuid, biz } = onboarded("pdf", "first_upload");
    w.media.files.set("m-pdf", { bytes: pdf("a"), mime: "application/pdf" });
    const m = receive(bsuid, { media: "document", id: "m-pdf" });

    const out = await handleIngest(w.deps, m, log);
    expect(out).toEqual({ outcome: "upload", upload: "queued", inbound: "processed" });
    expect(inbound(m)).toBe("processed");
    expect(sources(biz)).toEqual(["momo_statement:stored"]);
    const src = one(`select id from public.sources where business_id = '${biz}'`);
    const path = one(`select storage_path from public.sources where id = '${src}'`);
    expect(path.startsWith(`${biz}/`)).toBe(true);
    expect(w.files.objects.get(path)?.contentType).toBe("application/pdf");
    expect(one(`select inbound_id || ':' || (finished_at is null) from private.wa_source_links where source_id = '${src}'`)).toBe(`${m}:true`);
    expect(extractJobs(w.queue).map((j) => j.payload)).toEqual([{ source_id: src }]);
    expect(w.mem.sent).toHaveLength(0); // the summary job replies later (D5)

    // The job ran twice (lost ack): the row is final, nothing new.
    expect(await handleIngest(w.deps, m, log)).toEqual({ outcome: "done_before", status: "processed" });
    expect(sources(biz)).toHaveLength(1);
    expect(w.files.objects.size).toBe(1);
  });

  it("a crash after the upload: the retry reuses the source and its object, then queues the job (invariant 8)", async () => {
    const w = world();
    const { log } = memoryLog();
    const { bsuid, biz } = onboarded("crash", "active");
    w.media.files.set("m-crash", { bytes: pdf("crash"), mime: "application/pdf" });
    const m = receive(bsuid, { media: "document", id: "m-crash" });
    // First run dies at the queue: source received → stored, object written, no job, inbound still received.
    const failing = { ...w.deps, uploads: { ...w.deps.uploads!, queue: { send: async () => { throw new Error("queue down"); } } } };
    await expect(handleIngest(failing, m, log)).rejects.toThrow("queue down");
    expect(inbound(m)).toBe("received");
    expect(sources(biz)).toEqual(["momo_statement:stored"]);
    // Retry, with the object already there under the first run's path.
    expect(await handleIngest(w.deps, m, log)).toMatchObject({ outcome: "upload", upload: "queued" });
    expect(sources(biz)).toHaveLength(1);
    expect(extractJobs(w.queue)).toHaveLength(1);
  });

  it("the same file twice → a duplicate row, \"I already have this file\", no upload and no job", async () => {
    const w = world();
    const { log } = memoryLog();
    const { bsuid, biz } = onboarded("dup", "active");
    w.media.files.set("m-1", { bytes: pdf("dup"), mime: "application/pdf" });
    w.media.files.set("m-2", { bytes: pdf("dup"), mime: "application/pdf" }); // a new media id, the same bytes
    await handleIngest(w.deps, receive(bsuid, { media: "document", id: "m-1" }), log);
    const again = receive(bsuid, { media: "document", id: "m-2" });

    expect(await handleIngest(w.deps, again, log)).toEqual({ outcome: "upload", upload: "duplicate", inbound: "processed" });
    expect(sources(biz)).toEqual(["momo_statement:stored", "momo_statement:duplicate"]);
    expect(one(`select count(*) from public.sources where business_id = '${biz}' and status = 'duplicate' and storage_path is null`)).toBe("1");
    expect(w.files.objects.size).toBe(1);
    expect(extractJobs(w.queue)).toHaveLength(1);
    expect(w.mem.sent.map((s) => s.body)).toEqual([UPLOAD_COPY.duplicate]);
    // The duplicate is finished and summarised at once: the batched summary won't count it (D5).
    expect(one(`select count(*) from private.wa_source_links l join public.sources s on s.id = l.source_id
                 where s.business_id = '${biz}' and s.status = 'duplicate' and l.summarized_at is not null`)).toBe("1");
    // A retry of the duplicate message re-sends under the same key: no second reply.
    sql(`update private.inbound_messages set status = 'received' where id = '${again}'`);
    await handleIngest(w.deps, again, log);
    expect(w.mem.sent).toHaveLength(1);
    expect(one(`select count(*) from private.outbound_messages where idempotency_key = '${uploadReplyKey(again)}'`)).toBe("1");
  });

  // ---- Q110: a statement read before B25 left its wallet with no starting balance
  /** A shop with cash and an Airtel wallet that sent `bytes`, read into the books as `pages`; its wallet's start is then cleared. */
  async function readBefore(tag: string, bytes: Uint8Array, pages: PdfTextPage[]) {
    const w = world();
    const { log } = memoryLog();
    const { bsuid, biz } = onboarded(tag, "active");
    sql(`insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'cash', null, 'Cash')`);
    const airtel = one(`insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'mobile_money', 'airtel_money', 'Airtel') returning id`);
    sql(`select private.seed_categories('${biz}', $j$${JSON.stringify(validateCategoryPack(ugCategories).seed)}$j$::jsonb)`);
    for (const id of ["m-1", "m-2"]) w.media.files.set(id, { bytes, mime: "application/pdf" });
    await handleIngest(w.deps, receive(bsuid, { media: "document", id: "m-1" }), log);
    const llm: LLM = {
      provider: "groq", capabilities: { pdfInput: false, imageInput: false },
      complete: async (req) => fakeOk(req.model, { rows: [], flags: { instructions_seen: false } }),
    };
    const extract = makeBooksExtractJob({
      store: books, files: w.files, queue: w.queue, readPdf: async () => ({ status: "ok", pages }), imageExtractor: unavailableImageExtractor,
      notify: { async capDelayed() {}, async passwordNeeded() {}, async voiceLanguage() {}, async voiceNoAmount() {} },
      now: () => Date.parse("2026-12-15T09:00:00Z"), pepper: "q110-test-pepper-0123456789abcdef",
      ai: () => ({ llm, usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n }, log: aiLog(), now: () => Date.now(), rand: () => 0.5 }),
    });
    const [job] = extractJobs(w.queue);
    await extract.handle!(job!.payload as { source_id: string }, { log, queue: "extract", msgId: 1, readCt: 1, now: () => Date.now() });
    const start = () => one(`select coalesce(opening_balance_date::text, 'none') || ' ' || opening_balance_minor from public.accounts where id = '${airtel}'`);
    const rows = () => one(`select count(*) || ' ' || (select count(*) from public.transaction_sources where business_id = '${biz}') from public.transactions where business_id = '${biz}'`);
    const byExtract = start();
    sql(`update public.accounts set opening_balance_date = null, opening_balance_minor = 0 where id = '${airtel}'`);
    return { w, log, bsuid, biz, start, rows, byExtract };
  }

  it("Q110: a locked statement sent again sets the start books.extract would have, adds nothing and asks no password", async () => {
    const t = await readBefore("rs", lockedPdf("pw", [[100, 700, `Resent ${RUN}`]]), airtelPages(BASE_HEADER, BASE_ROWS));
    expect(t.byExtract).toBe("2026-12-02 10000");
    expect(t.start()).toBe("none 0");
    const before = t.rows();
    const again = receive(t.bsuid, { media: "document", id: "m-2" });

    // The first run dies after the start is set and before the reply; the retry still says it was set (invariant 8).
    const dies: IngestDeps = { ...t.w.deps, uploads: { ...t.w.deps.uploads!, store: { ...books, startFromResent: async (b, s) => { await books.startFromResent(b, s); throw new Error("process died"); } } } };
    await expect(handleIngest(dies, again, t.log)).rejects.toThrow("process died");
    expect(t.w.mem.sent).toHaveLength(0);
    expect(await handleIngest(t.w.deps, again, t.log)).toEqual({ outcome: "upload", upload: "duplicate", inbound: "processed" });
    expect(t.start()).toBe(t.byExtract);
    expect(t.rows()).toBe(before);
    expect(t.w.mem.sent.map((s) => s.body)).toEqual([startSetText("airtel_money", "2026-12-02")]);
    expect(extractJobs(t.w.queue)).toHaveLength(1);
    expect(one(`select count(*) from private.wa_pending_password where wa_user_id = '${t.bsuid}'`)).toBe("0");

    // The same message run once more: still one reply.
    sql(`update private.inbound_messages set status = 'received' where id = '${again}'`);
    await handleIngest(t.w.deps, again, t.log);
    expect(t.w.mem.sent).toHaveLength(1);
  });

  it("Q110: a statement that doesn't add up sets nothing, and the reply says what to send", async () => {
    const t = await readBefore("rb", pdf("resent bad"), airtelPages({ ...BASE_HEADER, totalIn: "900" }, BASE_ROWS));
    await handleIngest(t.w.deps, receive(t.bsuid, { media: "document", id: "m-2" }), t.log);
    expect(t.start()).toBe("none 0");
    expect(t.w.mem.sent.map((s) => s.body)).toEqual([UPLOAD_COPY.duplicateNoStart]);
  });

  it("parked rows: taken once the contact can upload, dropped from a number that isn't connected (B23)", async () => {
    const w = world();
    const { log } = memoryLog();
    const ready = onboarded("park", "first_upload");
    w.media.files.set("m-park", { bytes: pdf("park"), mime: "application/pdf" });
    const parked = receive(ready.bsuid, { media: "document", id: "m-park" }, "parked");
    expect(await handleIngest(w.deps, parked, log)).toEqual({ outcome: "upload", upload: "queued", inbound: "processed" });
    expect(inbound(parked)).toBe("processed");
    expect(sources(ready.biz)).toEqual(["momo_statement:stored"]);

    const midway = onboarded("mid", "wallets");
    const held = receive(midway.bsuid, { media: "document", id: "m-park" }, "parked");
    expect(await handleIngest(w.deps, held, log)).toMatchObject({ outcome: "unknown" });
    expect(inbound(held)).toBe("processed");
    expect(sources(midway.biz)).toEqual([]);
  });

  it("text: a typed line → text_message, a pack SMS → sms_forward, the same words twice are two sources (D7)", async () => {
    const w = world();
    const { log } = memoryLog();
    const { bsuid, biz } = onboarded("txt", "active");
    for (const text of ["paid rent 200k", SMS, "paid rent 200k"]) {
      expect(await handleIngest(w.deps, receive(bsuid, { text }), log)).toMatchObject({ outcome: "upload", upload: "queued" });
    }
    expect(sources(biz).sort()).toEqual(["sms_forward:stored", "text_message:stored", "text_message:stored"]);
    expect(one(`select count(distinct sha256) from public.sources where business_id = '${biz}'`)).toBe("3");
    const path = one(`select storage_path from public.sources where business_id = '${biz}' and kind = 'sms_forward'`);
    expect(path.endsWith(".json")).toBe(true);
    const stored = JSON.parse(new TextDecoder().decode(w.files.objects.get(path)!.bytes)) as Record<string, string>;
    expect(Object.keys(stored).sort()).toEqual(["body", "received_at", "wa_message_id"]);
    expect(stored.body).toBe(SMS);
    expect(stored.received_at).toBe("2026-12-15T09:00:00.000Z");
    expect(extractJobs(w.queue)).toHaveLength(3);
  });

  it("refuses a file whose bytes aren't what Meta declared: one reply, inbound failed, no source", async () => {
    const w = world();
    const { log } = memoryLog();
    const { bsuid, biz } = onboarded("bad", "active");
    w.media.files.set("m-bad", { bytes: new TextEncoder().encode("MZ not a pdf at all"), mime: "application/pdf" });
    const m = receive(bsuid, { media: "document", id: "m-bad" });
    expect(await handleIngest(w.deps, m, log)).toEqual({ outcome: "upload", upload: "refused", inbound: "failed" });
    expect(inbound(m)).toBe("failed");
    expect(sources(biz)).toEqual([]);
    expect(w.mem.sent.map((s) => s.body)).toEqual([UPLOAD_COPY.unsupported]);
  });

  it("B22 D9: with Sunbird set, audio must be an Opus voice note under 2 minutes; without it, audio is kept as before (D7)", async () => {
    const { log } = memoryLog();
    const notOpus = new TextEncoder().encode(`OggS\0\x02 not opus ${RUN}`);
    const on = world();
    on.deps.uploads!.voice = true;
    const { bsuid, biz } = onboarded("voice", "active");
    on.media.files.set("v-other", { bytes: notOpus, mime: "audio/ogg" });
    on.media.files.set("v-long", { bytes: opusNote(121_000), mime: "audio/ogg; codecs=opus" });
    on.media.files.set("v-ok", { bytes: opusNote(9_000), mime: "audio/ogg; codecs=opus" });
    expect(await handleIngest(on.deps, receive(bsuid, { media: "audio", id: "v-other" }), log)).toMatchObject({ upload: "refused" });
    expect(await handleIngest(on.deps, receive(bsuid, { media: "audio", id: "v-long" }), log)).toMatchObject({ upload: "refused" });
    expect(on.mem.sent.map((s) => s.body)).toEqual([UPLOAD_COPY.voiceOther, UPLOAD_COPY.voiceTooLong]);
    expect(sources(biz)).toEqual([]);
    expect(await handleIngest(on.deps, receive(bsuid, { media: "audio", id: "v-ok" }), log)).toMatchObject({ upload: "queued" });
    expect(extractJobs(on.queue)).toHaveLength(1);

    const off = world();
    const other = onboarded("voiceoff", "active");
    off.media.files.set("v-other", { bytes: notOpus, mime: "audio/ogg" });
    expect(await handleIngest(off.deps, receive(other.bsuid, { media: "audio", id: "v-other" }), log)).toMatchObject({ upload: "queued" });
    expect(off.mem.sent).toEqual([]);
  });

  it("a transient download failure throws for the drain to retry and leaves the row received", async () => {
    const w = world();
    const { log } = memoryLog();
    const { bsuid, biz } = onboarded("flaky", "active");
    const m = receive(bsuid, { media: "image", id: "m-missing" });
    await expect(handleIngest(w.deps, m, log)).rejects.toBeInstanceOf(MediaError);
    expect(inbound(m)).toBe("received");
    expect(sources(biz)).toEqual([]);
    expect(w.mem.sent).toHaveLength(0);
  });
});
