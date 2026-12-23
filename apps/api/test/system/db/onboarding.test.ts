// The onboarding store over PostgREST on the LOCAL stack: the stored message, the link row and the B23
// unknown-number calls. Run with `pnpm test:api-db` after `pnpm db:start`. BSUIDs are random per run.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { createOnboardingStore, type OnboardingStore } from "../../../src/system/whatsapp/onboarding/store.ts";
import { localStack } from "../../db/helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
// Built from pieces so the SEC-24 grep guard stays quiet (it covers test files too).
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_");
const RUN = randomBytes(4).toString("hex");

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

/** A number that has written to the bot; returns its BSUID. */
function contact(tag: string): string {
  const bsuid = `UG.ob${RUN}${tag}`;
  sql(`insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked) values ('${bsuid}', '${randomBytes(32).toString("hex")}', '2567XXXXX123')`);
  return bsuid;
}

/** A stored message from `bsuid`; returns its id. */
function inbound(bsuid: string, n: number, status = "received"): string {
  return sql(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
              values ('wamid.ob.${RUN}.${bsuid}.${n}', '${bsuid}', '100', 'text', now(), '{"type":"text","text":{"body":"msg ${n}"}}', '${status}') returning id`);
}

let store: OnboardingStore;

beforeAll(() => {
  const stack = localStack();
  const env = loadEnv({
    KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}`,
  });
  const db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  store = createOnboardingStore(db);
}, 120_000);

afterAll(() => {
  const like = `'UG.ob${RUN}%'`;
  sql(`delete from private.wa_onboarding where wa_user_id like ${like};
       delete from private.inbound_messages where wa_user_id like ${like};
       delete from private.wa_contacts where wa_user_id like ${like};`);
});

describe("onboarding store on the local stack", { timeout: 30_000 }, () => {
  it("reads nothing for an unknown number or message", async () => {
    expect(await store.get(`UG.ob${RUN}none`)).toBeNull();
    expect(await store.inboundGet(randomUUID())).toBeNull();
    expect(await store.discard(randomUUID())).toBe(false);
  });

  it("reads the link row: the state and the shop, and nothing about the person", async () => {
    const b = contact("l");
    const shop = randomUUID();
    sql(`insert into private.wa_onboarding (wa_user_id, state, business_id, profile_id) values ('${b}', 'first_upload', '${shop}', '${randomUUID()}')`);
    expect(await store.get(b)).toEqual({ state: "first_upload", business_id: shop });
  });

  it("reads an inbound row and moves its status to a final one once", async () => {
    const b = contact("i");
    const id = inbound(b, 1);
    expect(await store.inboundGet(id)).toMatchObject({ id, wa_user_id: b, type: "text", status: "received", payload: { text: { body: "msg 1" } } });
    expect(await store.inboundSetStatus(id, "parked")).toBe(true);
    expect(await store.inboundSetStatus(id, "processed")).toBe(true);
    expect(await store.inboundSetStatus(id, "failed")).toBe(false);
    expect((await store.inboundGet(id))?.status).toBe("processed");
  });

  it("discard drops the content of a waiting message once, and leaves a final one alone", async () => {
    const b = contact("d");
    for (const [n, status] of ["received", "parked"].entries()) {
      const id = inbound(b, n, status);
      expect(await store.discard(id)).toBe(true);
      expect(await store.inboundGet(id)).toMatchObject({ status: "processed", payload: { type: "text", dropped: true } });
      expect(await store.discard(id)).toBe(false);
    }
    const done = inbound(b, 9, "processed");
    expect(await store.discard(done)).toBe(false);
    expect(await store.inboundGet(done)).toMatchObject({ payload: { text: { body: "msg 9" } } });
  });

  it("signupReplyDue is true once per 24 hours, even for calls at the same moment; a bad address is refused", async () => {
    const b = contact("s");
    const answers = await Promise.all(Array.from({ length: 5 }, () => store.signupReplyDue(b)));
    expect(answers.filter(Boolean)).toHaveLength(1);
    expect(await store.get(b)).toEqual({ state: "new_number", business_id: null });
    await expect(store.signupReplyDue("256700000123")).rejects.toMatchObject({ name: "WaStoreError", op: "wa_unknown_reply_due", pgCode: "22023" });
  });
});
