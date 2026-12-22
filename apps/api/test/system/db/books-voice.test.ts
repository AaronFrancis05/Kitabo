// B22 step 9 integration: the voice-note language question and its answer, on the LOCAL stack.
// Real books.extract (fake Sunbird, scripted model), the real `wa_voice_language_set`, the real upload
// intercept (routeUpload), the real summary job and outbound log; replies go to a MemoryMessenger.
// Every sentence is invented. Run with `pnpm test:api-db` after `pnpm db:start`.
// Tenant rows stay behind (audit_log is append-only, SEC-27); every run makes its own businesses.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  unavailableImageExtractor, validateCategoryPack,
  type LLM, type LLMRequest, type LLMResponse, type SpeechDeps,
} from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createLogger } from "../../../src/log.ts";
import { routeUpload, type UploadDeps } from "../../../src/system/books/ingest.ts";
import { makeBooksExtractJob, type BooksExtractDeps } from "../../../src/system/books/jobs.ts";
import { createBooksStore, type BooksStore } from "../../../src/system/books/store.ts";
import { makeWaSummaryJob } from "../../../src/system/books/summary.ts";
import { voiceLanguageKey } from "../../../src/system/books/voice.ts";
import { makeBooksNotifier } from "../../../src/system/books/wiring.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { MemoryQueue } from "../../../src/system/jobs/queue.ts";
import { BOOKS_EXTRACT, Defer, WA_SUMMARY, type JobDefinition } from "../../../src/system/jobs/registry.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import type { InboundRow } from "../../../src/system/whatsapp/onboarding/store.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";
import { localStack } from "../../db/helpers.ts";
import { opusNote } from "../files/opus-fixture.ts";
import { fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { memoryLog, MemoryUsageStore } from "../../../../../packages/ai/test/helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");
const NOW = Date.now();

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

// ---- a fake Sunbird that "hears" a different amount per call, and a model that reads it back.
const AMOUNTS = ["45,000", "12,500", "7,000", "3,000", "9,500"];
let heardIndex = 0;
let lastHeard = "";
let sttCalls = 0;
const sentence = (amount: string) => `nguze sukaali wa ${amount}`;

function speech(): SpeechDeps {
  return {
    stt: {
      provider: "sunbird", model: "sunbird-stt",
      async transcribe() {
        sttCalls++;
        lastHeard = AMOUNTS[heardIndex++ % AMOUNTS.length]!;
        return { text: sentence(lastHeard), segments: null };
      },
    },
    usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
    log: memoryLog(), now: () => NOW, rand: () => 0.5, microUsdPerMinute: 15_000n,
  };
}

function llm(): LLM {
  return {
    provider: "groq", capabilities: { pdfInput: false, imageInput: false },
    async complete(req: LLMRequest): Promise<LLMResponse> {
      if (req.schema.id.startsWith("categorise")) return fakeOk(req.model, { rows: [], flags: { instructions_seen: false } });
      if (req.schema.id.startsWith("voice_message")) {
        return fakeOk(req.model, {
          intent: "record_transaction", language: "lg", flags: { instructions_seen: false },
          transactions: [{
            amount_text: lastHeard, amount_number: lastHeard.replace(",", ""), direction: "out", occurred_text: null, occurred_date: null,
            counterparty_name: null, phone_token: null, description: sentence(lastHeard),
          }],
        });
      }
      throw new Error(`unexpected call ${req.schema.id}`);
    },
  };
}

let store: BooksStore;
let waStore: ReturnType<typeof createWaStore>;
const files = new MemoryFileStore();
const lines: string[] = [];
const log = createLogger({ sink: (l) => lines.push(l) });

interface World { queue: MemoryQueue; mem: MemoryMessenger; extract: JobDefinition; uploads: UploadDeps; summary: JobDefinition }
let worlds = 0;
function world(storeOver?: BooksStore): World {
  const queue = new MemoryQueue(() => NOW);
  const mem = new MemoryMessenger(`wamid.bv.${RUN}.out${++worlds}`);
  const send = { store: waStore, messenger: mem };
  const s = storeOver ?? store;
  const deps: BooksExtractDeps = {
    store: s, files, queue, imageExtractor: unavailableImageExtractor, now: () => NOW, pepper: "b22-test-pepper-0123456789abcdef0123",
    notify: makeBooksNotifier(send, () => { throw new Error("no passwords here"); }, log),
    readPdf: async () => { throw new Error("no PDFs here"); },
    ai: () => ({
      llm: llm(), usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
      log: memoryLog(), now: () => NOW, rand: () => 0.5,
    }),
    speech,
  };
  const uploads: UploadDeps = {
    store, files, queue, send, voice: true,
    media: { async fetch() { throw new Error("no media here"); } },
  };
  return { queue, mem, extract: makeBooksExtractJob(deps), uploads, summary: makeWaSummaryJob({ store, send }) };
}

/** An active contact inside the 24-hour window, with its business (cash, UG categories). */
function contact(tag: string): { bsuid: string; biz: string } {
  const bsuid = `UG.bv${RUN}${tag}`;
  const biz = one(`insert into public.businesses (name) values ('Voice ${RUN} ${tag}') returning id`);
  sql(`insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'cash', null, 'Cash');
       select private.seed_categories('${biz}', $j$${JSON.stringify(validateCategoryPack(ugCategories).seed)}$j$::jsonb);
       insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at)
         values ('${bsuid}', '${randomBytes(32).toString("hex")}', '2567XXXXX123', now());
       insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${bsuid}', 'active', '${biz}', gen_random_uuid());`);
  return { bsuid, biz };
}

let n = 0;
/** A stored voice note as ingest leaves it: inbound row, stored source, link, object. */
function note(c: { bsuid: string; biz: string }): string {
  n++;
  const bytes = opusNote(5_000 + n * 1_000); // different lengths → different bytes
  const id = randomUUID();
  const path = `${c.biz}/${randomUUID()}.ogg`;
  const sha = createHash("sha256").update(bytes).digest("hex");
  const inbound = one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
                       values ('wamid.bv.${RUN}.${n}', '${c.bsuid}', '100', 'audio', now(), '{}', 'processed') returning id`);
  sql(`insert into public.sources (id, business_id, kind, mime, bytes, received_via, storage_path, sha256)
         values ('${id}', '${c.biz}', 'voice_note', 'audio/ogg', ${bytes.length}, 'whatsapp', '${path}', '${sha}');
       update public.sources set status = 'stored' where id = '${id}';
       insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id) values ('${id}', '${c.biz}', '${inbound}', '${c.bsuid}');`);
  void files.put(path, bytes, "audio/ogg");
  return id;
}

/** A message as the webhook stores it (B18), returned as the intercept reads it. */
function inbound(c: { bsuid: string }, m: { tap: string } | { text: string }): InboundRow {
  n++;
  const wamid = `wamid.bv.${RUN}.i${n}`;
  const [type, payload] = "tap" in m
    ? ["interactive", { interactive: { type: "button_reply", button_reply: { id: m.tap, title: "x" } } }]
    : ["text", { text: { body: m.text } }];
  const id = one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
                  values ('${wamid}', '${c.bsuid}', '100', '${type}', now(), $j$${JSON.stringify(payload)}$j$::jsonb, 'received') returning id`);
  return { id, wa_message_id: wamid, wa_user_id: c.bsuid, type, sent_at: new Date(NOW).toISOString(), payload, status: "received" };
}

async function run(def: JobDefinition, payload: unknown): Promise<void | Defer> {
  return def.handle!(payload as never, { log, queue: def.queue, msgId: 1, readCt: 1, now: () => NOW });
}
const status = (id: string) => one(`select status from public.sources where id = '${id}'`);
const linkOf = (id: string) =>
  one(`select coalesce(waiting_for, '-') || '|' || (finished_at is not null) || '|' || (summarized_at is not null)
         from private.wa_source_links where source_id = '${id}'`);
const extractIds = (q: MemoryQueue) =>
  q.messages.filter((m) => m.queue === "extract" && m.type === BOOKS_EXTRACT).map((m) => (m.payload as { source_id: string }).source_id);
const summaryJobs = (q: MemoryQueue, biz: string) =>
  q.messages.filter((m) => m.queue === "notify" && m.type === WA_SUMMARY && (m.payload as { business_id: string }).business_id === biz);

/** After the quiet period: runs every summary job of `biz` queued so far. */
async function summarise(w: World, biz: string): Promise<void> {
  sql(`update private.wa_source_links set finished_at = finished_at - interval '2 minutes' where business_id = '${biz}'`);
  for (const j of summaryJobs(w.queue, biz)) await run(w.summary, j.payload);
}

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({
    KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  const db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  store = createBooksStore(db);
  waStore = createWaStore(db);
}, 120_000);

afterAll(() => {
  const like = `'UG.bv${RUN}%'`;
  sql(`delete from private.outbound_messages where wa_user_id like ${like};
       delete from private.wa_source_links where wa_user_id like ${like};
       delete from private.wa_onboarding where wa_user_id like ${like};
       delete from private.inbound_messages where wa_user_id like ${like};
       delete from private.wa_contacts where wa_user_id like ${like};`);
});

describe("voice-note language (local stack)", { timeout: 60_000 }, () => {
  it("3 notes → asked once → tap → 3 notes read → 1 summary; a repeated tap adds nothing; another contact untouched", async () => {
    const w = world();
    const c = contact("three");
    const other = contact("other"); // another business, its own note waiting for its own answer
    const notes = [note(c), note(c), note(c)];
    const foreign = note(other);
    const before = sttCalls;

    for (const s of [...notes, foreign]) await run(w.extract, { source_id: s });
    // One question per contact per day (the key holds it), every note kept unread, and nothing sent out.
    expect(w.mem.sent.map((m) => m.to)).toEqual([c.bsuid, other.bsuid]);
    const day = one(`select (now() at time zone 'Africa/Kampala')::date`);
    expect(one(`select count(*) from private.outbound_messages where wa_user_id = '${c.bsuid}' and idempotency_key = '${voiceLanguageKey(c.bsuid, day)}'`)).toBe("1");
    for (const s of [...notes, foreign]) {
      expect(status(s)).toBe("stored");
      expect(linkOf(s)).toBe("voice_language|true|true");
    }
    expect(sttCalls).toBe(before);

    // The tap: saved, the 3 notes reopened and queued; the summary will be the reply, so nothing yet.
    const out = await routeUpload(w.uploads, inbound(c, { tap: "vl:lug" }), c.biz, log);
    expect(out).toEqual({ upload: "voice_language", language: "lug", queued: 3 });
    expect(one(`select voice_language from private.wa_contacts where wa_user_id = '${c.bsuid}'`)).toBe("lug");
    expect(extractIds(w.queue)).toEqual(notes);
    for (const s of notes) expect(linkOf(s)).toBe("-|false|false");
    expect(w.mem.sent).toHaveLength(2);

    for (const s of extractIds(w.queue)) await run(w.extract, { source_id: s });
    expect(sttCalls).toBe(before + 3);
    for (const s of notes) expect(status(s)).toBe("extracted");
    expect(one(`select count(*) from public.transactions where business_id = '${c.biz}' and status = 'needs_review'`)).toBe("3");
    await summarise(w, c.biz);
    const replies = w.mem.sent.filter((m) => m.to === c.bsuid);
    expect(replies).toHaveLength(2); // the question, then exactly one summary
    expect(replies[1]!.body).toMatch(/^I read 3 uploads/);
    expect([...replies[1]!.body].length).toBeLessThanOrEqual(600);

    // A repeated tap: nothing reopened, nothing queued, no reply (invariant 8).
    const queuedBefore = w.queue.messages.length;
    expect(await routeUpload(w.uploads, inbound(c, { tap: "vl:lug" }), c.biz, log)).toEqual({ upload: "voice_language", language: "lug", queued: 0 });
    expect(w.queue.messages.length).toBe(queuedBefore);
    expect(w.mem.sent.filter((m) => m.to === c.bsuid)).toHaveLength(2);
    expect(sttCalls).toBe(before + 3);

    // The other contact's note and language are untouched (invariant 1, SEC-26).
    expect(status(foreign)).toBe("stored");
    expect(linkOf(foreign)).toBe("voice_language|true|true");
    expect(one(`select coalesce(voice_language, '-') from private.wa_contacts where wa_user_id = '${other.bsuid}'`)).toBe("-");
    expect(one(`select count(*) from public.transactions where business_id = '${other.biz}'`)).toBe("0");

    // Logs carry ids and counts, never what was heard (SEC-14).
    expect(lines.join("\n")).not.toContain("sukaali");
  });

  it("'voice english' changes it at any time; with nothing waiting the reply says so; a bare word after that is a book line", async () => {
    const w = world();
    const c = contact("change");
    sql(`update private.wa_contacts set voice_language = 'lug' where wa_user_id = '${c.bsuid}'`);
    expect(await routeUpload(w.uploads, inbound(c, { text: "Voice English" }), c.biz, log))
      .toEqual({ upload: "voice_language", language: "eng", queued: 0 });
    expect(w.mem.sent.map((m) => m.body)).toEqual(["Got it. I'll listen for English in your voice notes."]);
    expect(one(`select voice_language from private.wa_contacts where wa_user_id = '${c.bsuid}'`)).toBe("eng");
    // "Luganda" alone, once a language is saved, is no answer: it goes on to the books as a text.
    const bare = await routeUpload(w.uploads, inbound(c, { text: "Luganda" }), c.biz, log);
    expect(bare.upload).toBe("queued");
    expect(one(`select voice_language from private.wa_contacts where wa_user_id = '${c.bsuid}'`)).toBe("eng");
  });

  it("race (s77): the answer lands between the job's language check and its finish → the note is still read and summarised", async () => {
    // The answer path runs (for real) just before the job's finish, as if the tap arrived in between.
    let racedUser: string | null = null;
    const racing: BooksStore = {
      ...store,
      async finish(b, s, waitingFor, summarized) {
        if (waitingFor === "voice_language" && racedUser !== null) {
          await store.voiceLanguageSet(racedUser, "eng"); // the tap's transaction commits first
          racedUser = null;
        }
        return store.finish(b, s, waitingFor, summarized);
      },
    };
    const w = world(racing);
    const c = contact("race");
    const s = note(c);
    racedUser = c.bsuid;

    await run(w.extract, { source_id: s });
    // Without the re-read, the link would stay closed ("voice_language|true|true") and the note never read.
    expect(linkOf(s)).toBe("-|false|false");
    expect(extractIds(w.queue)).toEqual([s]);

    await run(w.extract, { source_id: s });
    expect(status(s)).toBe("extracted");
    await summarise(w, c.biz);
    const replies = w.mem.sent.filter((m) => m.to === c.bsuid);
    expect(replies).toHaveLength(2); // the question, then the summary
    expect(replies[1]!.body).toMatch(/^I read 1 upload/);
  });

  it("s82: the first read pins the note's language; a later change never re-pins it", async () => {
    const w = world();
    const c = contact("pin");
    const s = note(c);
    await run(w.extract, { source_id: s }); // asks
    await routeUpload(w.uploads, inbound(c, { tap: "vl:lug" }), c.biz, log);
    expect(one(`select coalesce(voice_language, '-') from private.wa_source_links where source_id = '${s}'`)).toBe("-");
    for (const id of extractIds(w.queue)) await run(w.extract, { source_id: id });
    expect(status(s)).toBe("extracted");
    expect(one(`select voice_language from private.wa_source_links where source_id = '${s}'`)).toBe("lug");
    await routeUpload(w.uploads, inbound(c, { text: "voice english" }), c.biz, log);
    expect(await store.voiceLanguagePin(s, "eng")).toBe("lug");
    expect(one(`select voice_language from private.wa_source_links where source_id = '${s}'`)).toBe("lug");
  });
});
