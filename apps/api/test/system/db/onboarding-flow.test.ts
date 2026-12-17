// B19 step 9: the wa.ingest handler as a conversation, on the LOCAL stack with MemoryMessenger.
// Real store, real Auth admin, real outbound log; only Meta is replaced. Run with
// `pnpm test:api-db` after `pnpm db:start`. Tenant rows stay behind (audit_log is append-only);
// BSUIDs and phone hashes are random per run.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
import { createAuthAdmin } from "../../../src/system/auth/admin.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { MemoryMessenger, type ReplyButton } from "../../../src/system/whatsapp/messenger.ts";
import { handleIngest, type IngestDeps, replyKey } from "../../../src/system/whatsapp/onboarding/handler.ts";
import { BUTTON } from "../../../src/system/whatsapp/onboarding/input.ts";
import { createOnboardingStore } from "../../../src/system/whatsapp/onboarding/store.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_");
const RUN = randomBytes(4).toString("hex");
const VERSION = "2026-12-draft";
const COPY = { termsUrl: "https://kitabo.test/legal/terms", privacyUrl: "https://kitabo.test/legal/privacy" };

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], {
    encoding: "utf8",
  }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

/** A contact inside the 24-hour window, with a phone hash unless `phone` is false. */
function contact(tag: string, phone = true): string {
  const bsuid = `UG.fl${RUN}${tag}`;
  const p = phone ? `'${randomBytes(32).toString("hex")}', '2567XXXXX123'` : "null, null";
  sql(`insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at) values ('${bsuid}', ${p}, now())`);
  return bsuid;
}

type Msg = { text: string } | { button: string } | { media: "image" | "document" };
let seq = 0;

/** Stores one inbound message as B18 would (already redacted); returns its id. */
function receive(bsuid: string, m: Msg): string {
  seq += 1;
  let type: string;
  let payload: unknown;
  if ("text" in m) [type, payload] = ["text", { type: "text", text: { body: m.text } }];
  else if ("button" in m) [type, payload] = ["interactive", { type: "interactive", interactive: { type: "button_reply", button_reply: { id: m.button, title: "x" } } }];
  else [type, payload] = [m.media, { type: m.media, [m.media]: { id: `media${seq}` } }];
  const json = JSON.stringify(payload).replaceAll("'", "''");
  return sql(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
              values ('wamid.fl.${RUN}.${seq}', '${bsuid}', '100', '${type}', now(), '${json}') returning id`).split("\n")[0]!;
}

/** Throws on the first `n` sends, then delivers: a Meta outage after the step was applied. */
class FlakyMessenger extends MemoryMessenger {
  failures: number;
  constructor(failures: number) {
    super(`wamid.fl.${RUN}.out${++instances}`);
    this.failures = failures;
  }
  override async sendText(to: string, body: string) {
    if (this.failures-- > 0) throw new Error("meta down");
    return super.sendText(to, body);
  }
  override async sendButtons(to: string, body: string, buttons: readonly ReplyButton[]) {
    if (this.failures-- > 0) throw new Error("meta down");
    return super.sendButtons(to, body, buttons);
  }
}

let instances = 0;
/** A MemoryMessenger whose wamids are unique in the shared outbound log. */
const mm = () => new MemoryMessenger(`wamid.fl.${RUN}.out${++instances}`);

let base: Omit<IngestDeps, "send">;
let waStore: ReturnType<typeof createWaStore>;

function deps(messenger: MemoryMessenger): IngestDeps {
  return { ...base, send: { store: waStore, messenger } };
}

const state = (b: string) => sql(`select state from private.wa_onboarding where wa_user_id = '${b}'`);
const status = (id: string) => sql(`select status from private.inbound_messages where id = '${id}'`);
const business = (b: string) => sql(`select business_id from private.wa_onboarding where wa_user_id = '${b}'`);

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({
    KITABO_ENV: "test",
    SUPABASE_URL: stack.url,
    SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001",
    RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  const db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  base = { store: createOnboardingStore(db), auth: createAuthAdmin(db), copy: COPY, consentVersion: VERSION };
  waStore = createWaStore(db);
}, 120_000);

afterAll(() => {
  const like = `'UG.fl${RUN}%'`;
  sql(`delete from private.outbound_messages where wa_user_id like ${like}`);
  sql(`delete from private.wa_onboarding where wa_user_id like ${like}`);
  sql(`delete from private.inbound_messages where wa_user_id like ${like}`);
  sql(`delete from private.wa_contacts where wa_user_id like ${like}`);
});

describe("wa.ingest onboarding conversation (local stack + MemoryMessenger)", { timeout: 30_000 }, () => {
  it("walks hello → I agree → name → wallets → bank → first_upload, one reply per step", async () => {
    const mem = mm();
    const d = deps(mem);
    const { log } = memoryLog();
    const b = contact("h");

    const m1 = receive(b, { text: "hello" });
    expect(await handleIngest(d, m1, log)).toEqual({ outcome: "handled", step: "greet", result: "ok", sent: 1, inbound: "processed" });
    expect(mem.sent[0]?.buttons?.map((x) => x.id)).toEqual([BUTTON.agree, BUTTON.decline]);
    expect(mem.sent[0]?.body).toContain(COPY.termsUrl);
    expect(await handleIngest(d, m1, log)).toEqual({ outcome: "done_before", status: "processed" });

    const m2 = receive(b, { button: BUTTON.agree });
    expect(await handleIngest(d, m2, log)).toMatchObject({ step: "agree", result: "ok", sent: 1 });
    const biz = business(b);
    expect(sql(`select count(*) from public.consents where business_id = '${biz}'`)).toBe("4");
    // B20 (s57): the UG pack's categories arrive with the business (invariant 14: pack data, not SQL).
    expect(sql(`select count(*) from public.categories where business_id = '${biz}' and not is_custom`)).toBe(String(validateCategoryPack(ugCategories).seed.length));

    const m3 = receive(b, { text: "  Nakato Duka " });
    expect(await handleIngest(d, m3, log)).toMatchObject({ step: "name", result: "ok", sent: 1 });
    expect(mem.sent[2]?.buttons?.map((x) => x.id)).toEqual([BUTTON.mtn, BUTTON.airtel, BUTTON.both]);

    const m4 = receive(b, { button: BUTTON.both });
    expect(await handleIngest(d, m4, log)).toMatchObject({ step: "wallets", result: "ok", sent: 1 });

    const m5 = receive(b, { text: "No" });
    expect(await handleIngest(d, m5, log)).toMatchObject({ step: "bank", result: "ok", sent: 1 });
    expect(state(b)).toBe("first_upload");
    expect(sql(`select name from public.businesses where id = '${biz}'`)).toBe("Nakato Duka");
    expect(sql(`select string_agg(display_name, ',' order by display_name) from public.accounts where business_id = '${biz}'`)).toBe(
      "Airtel Money,Cash,MTN MoMo",
    );

    // first_upload: B20's work. Parked, no reply.
    const m6 = receive(b, { media: "document" });
    expect(await handleIngest(d, m6, log)).toMatchObject({ step: "none", result: "none", sent: 0, inbound: "parked" });
    expect(status(m6)).toBe("parked");

    expect(mem.sent).toHaveLength(5);
    expect(mem.sent.every((s) => s.to === b)).toBe(true);
    expect(sql(`select count(*) from private.outbound_messages where wa_user_id = '${b}' and wa_message_id is not null`)).toBe("5");
  });

  it("survives a send failure after the step applied: the retry replays, one Auth user, one reply (invariant 8)", async () => {
    const { log } = memoryLog();
    const b = contact("r");
    await handleIngest(deps(mm()), receive(b, { text: "hi" }), log);

    const flaky = new FlakyMessenger(1);
    const m2 = receive(b, { text: "I agree" });
    await expect(handleIngest(deps(flaky), m2, log)).rejects.toThrow("meta down");
    expect(state(b)).toBe("business_name");
    expect(status(m2)).toBe("received");

    expect(await handleIngest(deps(flaky), m2, log)).toMatchObject({ step: "agree", result: "replay", sent: 1, inbound: "processed" });
    expect(flaky.sent).toHaveLength(1);
    const uid = sql(`select auth_user_id from private.wa_onboarding where wa_user_id = '${b}'`);
    expect(sql(`select count(*) from auth.users where id = '${uid}'`)).toBe("1");
    expect(sql(`select count(*) from public.memberships where profile_id = '${uid}'`)).toBe("1");
    expect(sql(`select count(*) from public.businesses where id = '${business(b)}'`)).toBe("1");

    // The same job once more, as at-least-once delivery may run it: same rows, nothing re-sent.
    sql(`update private.inbound_messages set status = 'received' where id = '${m2}'`);
    const again = mm();
    expect(await handleIngest(deps(again), m2, log)).toMatchObject({ step: "agree", result: "replay", sent: 0 });
    expect(again.sent).toHaveLength(0);
    expect(sql(`select count(*) from public.memberships where profile_id = '${uid}'`)).toBe("1");
    expect(sql(`select wa_message_id is not null from private.outbound_messages where idempotency_key = '${replyKey(m2, 0)}'`)).toBe("t");
  });

  it("parks media before consent, and a decline drops every body; a rerun of the decline replays", async () => {
    const mem = mm();
    const { log } = memoryLog();
    const b = contact("d");
    const photo = receive(b, { media: "image" });
    expect(await handleIngest(deps(mem), photo, log)).toMatchObject({ step: "greet", result: "ok", sent: 1, inbound: "parked" });
    expect(mem.sent[0]?.buttons?.map((x) => x.id)).toEqual([BUTTON.agree, BUTTON.decline]);

    const no = receive(b, { text: "No thanks" });
    expect(await handleIngest(deps(mem), no, log)).toMatchObject({ step: "decline", result: "ok", sent: 1 });
    expect(state(b)).toBe("declined");
    expect(sql(`select count(*) from private.inbound_messages where wa_user_id = '${b}' and payload_redacted ->> 'dropped' is distinct from 'true'`)).toBe("0");
    expect(status(photo)).toBe("failed");
    expect(business(b)).toBe("");

    // Its own body is gone; the handler reads the decline off the row instead.
    sql(`update private.inbound_messages set status = 'received' where id = '${no}'`);
    expect(await handleIngest(deps(mem), no, log)).toMatchObject({ step: "decline", result: "replay", sent: 0, inbound: "processed" });

    // A decliner who writes again gets no reply.
    expect(await handleIngest(deps(mem), receive(b, { text: "hello?" }), log)).toMatchObject({ step: "none", sent: 0, inbound: "processed" });
    expect(mem.sent).toHaveLength(2);
  });

  it("drops parked media from someone who never agreed after 24 hours (SEC-03)", async () => {
    const { log } = memoryLog();
    const b = contact("s");
    const photo = receive(b, { media: "image" });
    await handleIngest(deps(mm()), photo, log);
    expect(status(photo)).toBe("parked");
    sql(`update private.inbound_messages set received_at = now() - interval '25 hours' where id = '${photo}'`);
    sql(`select private.wa_drop_unconsented()`);
    expect(sql(`select status || '|' || (payload_redacted ->> 'dropped') from private.inbound_messages where id = '${photo}'`)).toBe("failed|true");
  });

  it("tells a phone-less sender once, then stays quiet (D7)", async () => {
    const mem = mm();
    const { log } = memoryLog();
    const b = contact("u", false);
    expect(await handleIngest(deps(mem), receive(b, { text: "hello" }), log)).toMatchObject({ step: "reask", result: "ok", sent: 1 });
    expect(await handleIngest(deps(mem), receive(b, { text: "hello??" }), log)).toMatchObject({ step: "reask", result: "ok", sent: 0 });
    expect(state(b)).toBe("new_number");
    expect(mem.sent).toHaveLength(1);
  });

  it("does nothing for a missing inbound row", async () => {
    expect(await handleIngest(deps(mm()), randomUUID(), memoryLog().log)).toEqual({ outcome: "missing" });
  });
});
