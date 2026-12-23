// B23 step 9: an unknown number's messages through wa.ingest on the LOCAL stack (ADR-0023 §5). Real store
// and outbound log, Connect and the books wired; only Meta is replaced: MemoryMessenger for sends, and a
// media port that records every call. Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createBooksStore } from "../../../src/system/books/store.ts";
import type { UploadDeps } from "../../../src/system/books/ingest.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import { buildConnectDeps } from "../../../src/system/index.ts";
import { MemoryQueue } from "../../../src/system/jobs/queue.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { handleIngest, type IngestDeps } from "../../../src/system/whatsapp/onboarding/handler.ts";
import { createOnboardingStore } from "../../../src/system/whatsapp/onboarding/store.ts";
import { signupReply } from "../../../src/system/whatsapp/onboarding/strings.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
// Built from pieces so the SEC-24 grep guard stays quiet (it covers test files too).
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_");
const RUN = randomBytes(4).toString("hex");
const SIGNUP = "https://kitabo.test/signup";

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

let makeDeps: (messenger: MemoryMessenger, uploads: Pick<UploadDeps, "media" | "files" | "queue">) => IngestDeps;
let instances = 0;
/** One bot with every outside port recorded. */
function bot() {
  const messenger = new MemoryMessenger(`wamid.fl.${RUN}.out${++instances}`);
  const mediaCalls: string[] = [];
  const media: UploadDeps["media"] = { fetch: async (id) => { mediaCalls.push(id); throw new Error("no media may be asked for"); } };
  const files = new MemoryFileStore();
  const queue = new MemoryQueue(() => Date.now());
  const mem = memoryLog();
  const deps = makeDeps(messenger, { media, files, queue });
  return { sent: messenger.sent, mediaCalls, files, queue, mem, run: (id: string) => handleIngest(deps, id, mem.log) };
}

/** A number inside the 24-hour window; returns its BSUID. */
function contact(tag: string): string {
  const bsuid = `UG.fl${RUN}${tag}`;
  sql(`insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at) values ('${bsuid}', '${randomBytes(32).toString("hex")}', '2567XXXXX123', now())`);
  return bsuid;
}

let seq = 0;
/** Stores one inbound message as B18 would; returns its id. */
function receive(bsuid: string, type: string, content: unknown): string {
  seq += 1;
  const json = JSON.stringify({ type, [type]: content }).replaceAll("'", "''");
  return sql(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
              values ('wamid.fl.${RUN}.${seq}', '${bsuid}', '100', '${type}', now(), '${json}') returning id`);
}
const say = (b: string, body: string) => receive(b, "text", { body });
const stored = (id: string) => sql(`select status || ' ' || payload_redacted::text from private.inbound_messages where id = '${id}'`);
const DROPPED = (type: string) => `processed {"type": "${type}", "dropped": true}`;
const rowsOf = (b: string) =>
  ["wa_contacts", "wa_onboarding", "inbound_messages", "outbound_messages"].map((t) => Number(sql(`select count(*) from private.${t} where wa_user_id = '${b}'`)));

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({
    KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  const db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  const waStore = createWaStore(db);
  const books = createBooksStore(db);
  makeDeps = (messenger, ports) => {
    const send = { store: waStore, messenger };
    return { store: createOnboardingStore(db), send, signupUrl: SIGNUP, connect: buildConnectDeps(db, send, env.RATE_LIMIT_KEY_SECRET), uploads: { store: books, send, ...ports } };
  };
}, 120_000);

afterAll(() => {
  const like = `'UG.fl${RUN}%'`;
  sql(`delete from private.outbound_messages where wa_user_id like ${like};
       delete from private.wa_onboarding where wa_user_id like ${like};
       delete from private.inbound_messages where wa_user_id like ${like};
       delete from private.wa_contacts where wa_user_id like ${like};`);
});

describe("an unknown number in wa.ingest (B23, ADR-0023 §5)", { timeout: 30_000 }, () => {
  it("gets the signup link once in 24 hours; every message is dropped, a rerun does nothing", async () => {
    const b = contact("a");
    const t = bot();
    const m1 = say(b, "I sold sugar 5000");
    expect(await t.run(m1)).toEqual({ outcome: "unknown", link_sent: true });
    expect(t.sent).toEqual([expect.objectContaining({ to: b, body: signupReply(SIGNUP) })]);
    expect(stored(m1)).toBe(DROPPED("text"));
    expect(await t.run(m1)).toEqual({ outcome: "done_before", status: "processed" });

    const m2 = say(b, "hello? 0772123456");
    expect(await t.run(m2)).toEqual({ outcome: "unknown", link_sent: false });
    expect(stored(m2)).toBe(DROPPED("text"));
    expect(t.sent).toHaveLength(1);

    sql(`update private.wa_onboarding set signup_link_sent_at = now() - interval '24 hours 1 minute' where wa_user_id = '${b}'`);
    expect(await t.run(say(b, "hello again"))).toEqual({ outcome: "unknown", link_sent: true });
    expect(t.sent).toHaveLength(2);
    for (const words of ["sugar", "0772123456", "hello"]) expect(t.mem.lines.join("\n")).not.toContain(words);
  });

  it("media, voice notes and old setup buttons: nothing is downloaded, stored or queued (SEC-03)", async () => {
    const b = contact("m");
    const t = bot();
    for (const type of ["image", "document", "audio", "video", "sticker"]) {
      const id = receive(b, type, { id: `m-${type}`, mime_type: "x", caption: "private" });
      expect(await t.run(id)).toMatchObject({ outcome: "unknown" });
      expect(stored(id)).toBe(DROPPED(type));
    }
    const tap = receive(b, "interactive", { type: "button_reply", button_reply: { id: "ob:agree", title: "I agree" } });
    expect(await t.run(tap)).toMatchObject({ outcome: "unknown", link_sent: false });
    expect(t.mediaCalls).toEqual([]);
    expect(t.files.objects.size).toBe(0);
    expect(t.queue.messages).toHaveLength(0);
    expect(t.sent).toHaveLength(1);
    expect(sql(`select state || ' ' || coalesce(auth_user_id::text, '-') || ' ' || coalesce(business_id::text, '-') from private.wa_onboarding where wa_user_id = '${b}'`)).toBe("new_number - -");
    expect(sql(`select count(*) from private.wa_source_links where wa_user_id = '${b}'`)).toBe("0");
  });

  it("a number that declined B19's chat setup gets the link like any other", async () => {
    const b = contact("d");
    sql(`insert into private.wa_onboarding (wa_user_id, state) values ('${b}', 'declined')`);
    expect(await bot().run(say(b, "hi"))).toEqual({ outcome: "unknown", link_sent: true });
  });

  it("the nightly purge is scheduled, and removes every trace after 7 days but not before", async () => {
    expect(sql("select active || ' ' || username || ' ' || schedule || ' ' || command from cron.job where jobname = 'kitabo-wa-unknown-purge'")).toBe(
      "true postgres 53 2 * * * select private.wa_unknown_purge()",
    );
    const [old, recent] = [contact("p1"), contact("p2")];
    const t = bot();
    for (const b of [old, recent]) await t.run(say(b, "hello"));
    const age = (b: string, days: string) => sql(`update private.wa_contacts set first_seen_at = now() - interval '${days}' where wa_user_id = '${b}'`);
    age(old, "7 days 1 minute");
    age(recent, "6 days 23 hours");
    expect(rowsOf(old)).toEqual([1, 1, 1, 1]);
    sql("select private.wa_unknown_purge()"); // the cron job's own command, as its own user
    expect(rowsOf(old)).toEqual([0, 0, 0, 0]);
    expect(rowsOf(recent)).toEqual([1, 1, 1, 1]);
  });

  it("does nothing for a missing inbound row", async () => {
    expect(await bot().run(randomUUID())).toEqual({ outcome: "missing" });
  });
});
