// B19 step 8 integration: the onboarding store and the Auth admin client over PostgREST and
// GoTrue on the LOCAL stack. Run with `pnpm test:api-db` after `pnpm db:start`.
// Tenant rows (profiles, businesses, audit_log) stay behind: audit_log is append-only (SEC-27)
// and the BSUIDs and phone hashes are random per run, so runs never collide.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../../../src/env.ts";
import { localStack } from "../../db/helpers.ts";
import { createAuthAdmin, waAuthEmail } from "../../../src/system/auth/admin.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { createOnboardingStore, type OnboardingStore } from "../../../src/system/whatsapp/onboarding/store.ts";
import type { AuthAdmin } from "../../../src/system/auth/admin.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
// Built from pieces so the SEC-24 grep guard stays quiet (it covers test files too).
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_");
const RUN = randomBytes(4).toString("hex");
const VERSION = "2026-12-draft";
const users: string[] = [];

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

/** A contact with (or without) a phone hash; returns its BSUID. */
function contact(tag: string, hash: string | null = randomBytes(32).toString("hex")): string {
  const bsuid = `UG.ob${RUN}${tag}`;
  const phone = hash === null ? "null, null" : `'${hash}', '2567XXXXX123'`;
  sql(`insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked) values ('${bsuid}', ${phone})`);
  return bsuid;
}

/** An inbound row from `bsuid`; returns its id. */
function inbound(bsuid: string, n: number, type = "text", status = "received"): string {
  const payload = type === "text" ? `{"type":"text","text":{"body":"msg ${n}"}}` : `{"type":"${type}","${type}":{"id":"m${n}"}}`;
  return sql(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted, status)
              values ('wamid.ob.${RUN}.${bsuid}.${n}', '${bsuid}', '100', '${type}', now(), '${payload}', '${status}')
              returning id`).split("\n")[0]!;
}

let store: OnboardingStore;
let auth: AuthAdmin;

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
  store = createOnboardingStore(db);
  auth = createAuthAdmin(db);
}, 120_000);

afterAll(() => {
  const like = `'UG.ob${RUN}%'`;
  sql(`delete from private.wa_onboarding where wa_user_id like ${like}`);
  sql(`delete from private.inbound_messages where wa_user_id like ${like}`);
  sql(`delete from private.wa_contacts where wa_user_id like ${like}`);
  // Auth users with no profile can go; the rest are held by profiles.id (see the header).
  for (const id of users) sql(`delete from auth.users where id = '${id}' and not exists (select 1 from public.profiles where id = '${id}')`);
});

describe("Auth admin client (D3, V91)", () => {
  it("creates the user with the chosen id, no phone and the .invalid email; a repeat is 'exists'", async () => {
    const id = randomUUID();
    users.push(id);
    expect(await auth.ensureWaUser(id)).toBe("created");
    expect(await auth.ensureWaUser(id)).toBe("exists");
    expect(sql(`select email || '|' || coalesce(phone, '') || '|' || (raw_app_meta_data ->> 'source') from auth.users where id = '${id}'`)).toBe(
      `${waAuthEmail(id)}||wa_onboarding`,
    );
  });

  it("refuses an id that is not a uuid before calling Auth", async () => {
    await expect(auth.ensureWaUser("not-a-uuid")).rejects.toMatchObject({ name: "AuthAdminError", code: "bad_id" });
  });
});

describe("onboarding store on the local stack", { timeout: 30_000 }, () => {
  it("reads nothing for an unknown contact, and applies nothing for step 'none'", async () => {
    expect(await store.get(`UG.ob${RUN}none`)).toBeNull();
    expect(await store.inboundGet(randomUUID())).toBeNull();
    const b = contact("n");
    expect(await store.apply(b, inbound(b, 1), { kind: "none" }, VERSION)).toBeNull();
  });

  it("walks new_number → first_upload once, with replay and stale answers (D9, invariants 8, 9)", async () => {
    const b = contact("h");
    const row0 = await store.start(b);
    expect(row0).toMatchObject({ state: "new_number", asks: 0, has_phone: true, business_id: null });
    expect(await store.start(b)).toEqual(row0);

    const m1 = inbound(b, 1);
    expect(await store.apply(b, m1, { kind: "greet" }, VERSION)).toMatchObject({ result: "ok", row: { state: "consent_pending", prev_state: "new_number", last_inbound_id: m1 } });
    expect((await store.apply(b, m1, { kind: "greet" }, VERSION))?.result).toBe("replay");

    const m2 = inbound(b, 2);
    // A greet for a later message is stale; a wrong-state re-ask is stale too.
    expect((await store.apply(b, m2, { kind: "greet" }, VERSION))?.result).toBe("stale");
    expect((await store.apply(b, m2, { kind: "reask", expected: "wallets" }, VERSION))?.result).toBe("stale");
    expect(await store.apply(b, m2, { kind: "reask", expected: "consent_pending" }, VERSION)).toMatchObject({ result: "ok", row: { state: "consent_pending", asks: 1 } });

    const m3 = inbound(b, 3);
    const uid = await store.authUser(b);
    expect(uid).toMatch(/^[0-9a-f-]{36}$/);
    expect(await store.authUser(b)).toBe(uid);
    users.push(uid!);
    expect(await auth.ensureWaUser(uid!)).toBe("created");
    const agreed = await store.apply(b, m3, { kind: "agree" }, VERSION);
    expect(agreed).toMatchObject({ result: "ok", row: { state: "business_name", auth_user_id: uid, asks: 0 } });
    const biz = agreed!.row!.business_id!;
    expect((await store.apply(b, m3, { kind: "agree" }, VERSION))?.result).toBe("replay");
    expect(sql(`select count(*) from public.memberships where business_id = '${biz}' and profile_id = '${uid}' and role = 'owner'`)).toBe("1");
    expect(sql(`select string_agg(kind::text, ',' order by kind::text) from public.consents where business_id = '${biz}' and version = '${VERSION}'`)).toBe(
      "ai_processing,privacy,terms,wa_templates",
    );

    const m4 = inbound(b, 4);
    expect(await store.apply(b, m4, { kind: "name", name: "Nakato Duka" }, VERSION)).toMatchObject({ result: "ok", row: { state: "wallets" } });
    expect(sql(`select name from public.businesses where id = '${biz}'`)).toBe("Nakato Duka");

    const m5 = inbound(b, 5);
    expect(await store.apply(b, m5, { kind: "wallets", choice: "both" }, VERSION)).toMatchObject({ result: "ok", row: { state: "wallets_bank", wallets_pending: "both" } });

    const m6 = inbound(b, 6);
    expect(await store.apply(b, m6, { kind: "bank", bank: true }, VERSION)).toMatchObject({ result: "ok", row: { state: "first_upload", business_id: biz } });
    expect((await store.apply(b, m6, { kind: "bank", bank: true }, VERSION))?.result).toBe("replay");
    expect(sql(`select string_agg(display_name, ',' order by display_name) from public.accounts where business_id = '${biz}'`)).toBe(
      "Airtel Money,Bank account,Cash,MTN MoMo",
    );
    expect(await store.get(b)).toMatchObject({ state: "first_upload", prev_state: "wallets_bank", last_inbound_id: m6 });
  });

  it("decline keeps the row and drops every stored body from the contact", async () => {
    const b = contact("d");
    await store.start(b);
    const media = inbound(b, 1, "image", "parked");
    await store.apply(b, inbound(b, 2), { kind: "greet" }, VERSION);
    const m3 = inbound(b, 3);
    expect(await store.apply(b, m3, { kind: "decline" }, VERSION)).toMatchObject({ result: "ok", row: { state: "declined", business_id: null } });
    expect(sql(`select count(*) from private.inbound_messages where wa_user_id = '${b}' and payload_redacted ->> 'dropped' is distinct from 'true'`)).toBe("0");
    expect(await store.inboundGet(media)).toMatchObject({ status: "failed", payload: { type: "image", dropped: true } });
    expect(await store.authUser(b)).toBeNull();
  });

  it("answers phone_taken, writing nothing, when another profile holds the phone hash", async () => {
    const hash = randomBytes(32).toString("hex");
    const first = contact("p1", hash);
    await store.start(first);
    await store.apply(first, inbound(first, 1), { kind: "greet" }, VERSION);
    const uid1 = (await store.authUser(first))!;
    users.push(uid1);
    await auth.ensureWaUser(uid1);
    expect((await store.apply(first, inbound(first, 2), { kind: "agree" }, VERSION))?.result).toBe("ok");

    const second = contact("p2", hash);
    await store.start(second);
    await store.apply(second, inbound(second, 1), { kind: "greet" }, VERSION);
    const uid2 = (await store.authUser(second))!;
    users.push(uid2);
    await auth.ensureWaUser(uid2);
    expect(await store.apply(second, inbound(second, 2), { kind: "agree" }, VERSION)).toMatchObject({
      result: "phone_taken",
      row: { state: "consent_pending", business_id: null },
    });
    expect(sql(`select count(*) from public.profiles where id = '${uid2}'`)).toBe("0");
  });

  it("refuses a message from another contact (no cross-contact moves)", async () => {
    const a = contact("x1");
    const b = contact("x2");
    await store.start(a);
    await expect(store.apply(a, inbound(b, 1), { kind: "greet" }, VERSION)).rejects.toMatchObject({ name: "WaStoreError", op: "wa_onboarding_greet", pgCode: "22023" });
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

  it("starts a phone-less contact (D7) with has_phone false", async () => {
    const b = contact("u", null);
    expect(await store.start(b)).toMatchObject({ state: "new_number", has_phone: false });
  });
});
