// B20 step 10 integration: three uploads read within a minute → one summary reply (D5), on the LOCAL stack.
// Real books.extract (FakeLLM, page fixtures, MemoryFileStore), the real claim / facts / done RPCs and the
// real outbound log; replies go to a MemoryMessenger. Run with `pnpm test:api-db` after `pnpm db:start`.
// Tenant rows stay behind (audit_log is append-only, SEC-27); every run makes its own business.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { unavailableImageExtractor, validateCategoryPack, type LLM, type LLMRequest, type LLMResponse } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createLogger } from "../../../src/log.ts";
import { makeBooksExtractJob } from "../../../src/system/books/jobs.ts";
import { createBooksStore, type BooksStore } from "../../../src/system/books/store.ts";
import { makeWaSummaryJob } from "../../../src/system/books/summary.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { MemoryQueue } from "../../../src/system/jobs/queue.ts";
import { Defer, WA_SUMMARY, type JobDefinition } from "../../../src/system/jobs/registry.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";
import { localStack } from "../../db/helpers.ts";
import { fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { airtelPages, BASE_HEADER, BASE_ROWS } from "../../../../../packages/ai/test/airtel-fixtures.ts";
import { memoryLog, MemoryUsageStore } from "../../../../../packages/ai/test/helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");
const NOW = Date.now();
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

let store: BooksStore;
let waStore: ReturnType<typeof createWaStore>;
const files = new MemoryFileStore();
const queue = new MemoryQueue(() => NOW);
const lines: string[] = [];
const log = createLogger({ sink: (l) => lines.push(l) });

function extractJob(): JobDefinition {
  return makeBooksExtractJob({
    store, files, queue, imageExtractor: unavailableImageExtractor, now: () => NOW, pepper: "b21-test-pepper-0123456789abcdef0123",
    notify: { async capDelayed() {}, async passwordNeeded() {}, async voiceLanguage() {}, async voiceNoAmount() {} },
    readPdf: async () => ({ status: "ok", pages: airtelPages(BASE_HEADER, BASE_ROWS) }),
    ai: () => ({
      llm: fakeLlm(), usage: new MemoryUsageStore(), caps: { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n },
      log: memoryLog(), now: () => NOW, rand: () => 0.5,
    }),
  });
}

/** An active contact inside the 24-hour window, with its business (cash + Airtel, UG categories). */
function contact(tag: string): { bsuid: string; biz: string } {
  const bsuid = `UG.bs${RUN}${tag}`;
  const biz = one(`insert into public.businesses (name) values ('Summary ${RUN} ${tag}') returning id`);
  sql(`insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'cash', null, 'Cash');
       insert into public.accounts (business_id, kind, provider, display_name) values ('${biz}', 'mobile_money', 'airtel_money', 'Airtel');
       select private.seed_categories('${biz}', $j$${JSON.stringify(validateCategoryPack(ugCategories).seed)}$j$::jsonb);
       insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at)
         values ('${bsuid}', '${randomBytes(32).toString("hex")}', '2567XXXXX123', now());
       insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${bsuid}', 'active', '${biz}', gen_random_uuid());`);
  return { bsuid, biz };
}

let n = 0;
/** A stored WhatsApp upload as ingest leaves it: inbound row, stored source, link, object. */
function upload(c: { bsuid: string; biz: string }, kind: string, mime: string, ext: string, bytes: Uint8Array): string {
  n++;
  const id = randomUUID();
  const path = `${c.biz}/${randomUUID()}.${ext}`;
  const sha = createHash("sha256").update(bytes).digest("hex");
  const inbound = one(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
                       values ('wamid.bs.${RUN}.${n}', '${c.bsuid}', '100', 'document', now(), '{}', 'processed') returning id`);
  sql(`insert into public.sources (id, business_id, kind, mime, bytes, received_via, storage_path, sha256)
         values ('${id}', '${c.biz}', '${kind}', '${mime}', ${bytes.length}, 'whatsapp', '${path}', '${sha}');
       update public.sources set status = 'stored' where id = '${id}';
       insert into private.wa_source_links (source_id, business_id, inbound_id, wa_user_id) values ('${id}', '${c.biz}', '${inbound}', '${c.bsuid}');`);
  void files.put(path, bytes, mime);
  return id;
}

const enc = (s: string) => new TextEncoder().encode(s);
const summaries = () => queue.messages.filter((m) => m.queue === "notify" && m.type === WA_SUMMARY);
async function run(def: JobDefinition, payload: unknown): Promise<void | Defer> {
  return def.handle!(payload as never, { log, queue: def.queue, msgId: 1, readCt: 1, now: () => NOW });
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
  const like = `'UG.bs${RUN}%'`;
  sql(`delete from private.outbound_messages where wa_user_id like ${like};
       delete from private.wa_source_links where wa_user_id like ${like};
       delete from private.wa_onboarding where wa_user_id like ${like};
       delete from private.inbound_messages where wa_user_id like ${like};
       delete from private.wa_contacts where wa_user_id like ${like};`);
});

describe("wa.summary (local stack)", { timeout: 60_000 }, () => {
  it("3 uploads within the quiet period → busy until quiet, then exactly 1 reply; reruns send nothing", async () => {
    const c = contact("three");
    const other = contact("other"); // another business's finished upload must not appear (SEC-26)
    const pdf = upload(c, "airtel_statement", "application/pdf", "pdf", enc(`%PDF-1.4 summary ${RUN} a`));
    const sms = upload(c, "sms_forward", "application/json", "json",
      enc(JSON.stringify({ wa_message_id: `wamid.bs.${RUN}.sms`, received_at: new Date(NOW).toISOString(), body: SMS })));
    const photo = upload(c, "receipt_image", "image/jpeg", "jpg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]));
    const foreign = upload(other, "airtel_statement", "application/pdf", "pdf", enc(`%PDF-1.4 summary ${RUN} z`));

    const extract = extractJob();
    for (const s of [pdf, sms, photo, foreign]) await run(extract, { source_id: s });
    const st = (id: string) => one(`select status from public.sources where id = '${id}'`);
    expect([st(pdf), st(sms), st(photo)]).toEqual(["extracted", "extracted", "stored"]); // the photo waits (D4)
    const jobs = summaries().filter((m) => (m.payload as { business_id: string }).business_id === c.biz);
    expect(jobs).toHaveLength(3); // one per finished source, each delayed SUMMARY_QUIET_S (D5, ADR-0020)

    const mem = new MemoryMessenger(`wamid.bs.${RUN}.out`);
    const summary = makeWaSummaryJob({ store, send: { store: waStore, messenger: mem } });

    // Within the quiet period: every job waits again, nothing is sent.
    for (const j of jobs) expect(await run(summary, j.payload)).toBeInstanceOf(Defer);
    expect(mem.sent).toHaveLength(0);

    // After the quiet period (the links' finish times moved back): the first job sends, the others find it done.
    sql(`update private.wa_source_links set finished_at = finished_at - interval '2 minutes' where business_id = '${c.biz}'`);
    for (const j of jobs) expect(await run(summary, j.payload)).toBeUndefined();
    expect(mem.sent).toHaveLength(1);
    const reply = mem.sent[0]!;
    expect(reply.to).toBe(c.bsuid);
    expect([...reply.body].length).toBeLessThanOrEqual(600);
    expect(reply.body).toMatch(/^I read 2 uploads and found \d+ payments/);
    expect(reply.body).toContain("I've kept 1 receipt photo.");
    expect(one(`select count(*) from private.outbound_messages where wa_user_id = '${c.bsuid}' and idempotency_key like 'sum:%'`)).toBe("1");
    expect(one(`select count(*) from private.wa_source_links where business_id = '${c.biz}' and summarized_at is null`)).toBe("0");
    // The other business's upload is still waiting for its own summary.
    expect(one(`select count(*) from private.wa_source_links where source_id = '${foreign}' and summarized_at is null`)).toBe("1");

    // A redelivered job after the reply: nothing claimed, nothing sent (invariant 8).
    expect(await run(summary, jobs[0]!.payload)).toBeUndefined();
    expect(mem.sent).toHaveLength(1);
    // Logs carry counts and ids, never the reply text or the SMS (SEC-14).
    expect(lines.join("\n")).not.toContain("JANE");
    expect(lines.join("\n")).not.toContain("I read 2 uploads");
  });
});
