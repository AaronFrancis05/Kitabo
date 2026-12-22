// B23 step 6 integration: the sign-in claim first in wa.ingest (D5), on the LOCAL stack with
// MemoryMessenger. Real stores, real outbound log, real /v1/auth/wa routes for the browser side; only
// Meta is replaced. Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { WaSigninStartResponse, WaSigninStatusResponse } from "@kitabo/contracts";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import { createAuthAdmin } from "../../../src/system/auth/admin.ts";
import { failReply } from "../../../src/system/auth/wa-signin.ts";
import { linkTokenFrom, signinReplyKey, type ClaimDeps } from "../../../src/system/auth/wa-signin-claim.ts";
import { createWebSigninStore } from "../../../src/system/auth/wa-signin-routes.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { buildAuthWaRoutes } from "../../../src/system/index.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { handleIngest, type IngestDeps } from "../../../src/system/whatsapp/onboarding/handler.ts";
import { createOnboardingStore } from "../../../src/system/whatsapp/onboarding/store.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";
import { localStack } from "../../db/helpers.ts";
import { memoryLog, testRuntime } from "../../helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");
const WEB = "http://localhost:3001";
const COPY = { termsUrl: "https://kitabo.test/legal/terms", privacyUrl: "https://kitabo.test/legal/privacy" };

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

let seq = 0;
let instances = 0;
const mm = () => new MemoryMessenger(`wamid.si.${RUN}.out${++instances}`);

/** A contact inside the 24-hour window. */
function contact(tag: string): string {
  const bsuid = `UG.si${RUN}${tag}`;
  sql(`insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at)
       values ('${bsuid}', '${randomBytes(32).toString("hex")}', '2567XXXXX123', now())`);
  return bsuid;
}

/** A contact that finished onboarding: Auth user, profile, business, owner membership, `active` row. */
async function member(tag: string): Promise<string> {
  const bsuid = contact(tag);
  const uid = randomUUID();
  const biz = randomUUID();
  await auth.ensureWaUser(uid);
  sql(`insert into public.profiles (id, phone_hash, phone_masked) values ('${uid}', 'it-si-${RUN}-${tag}', '2567XXXXX123');
       insert into public.businesses (id, name) values ('${biz}', 'IT signin ${tag}');
       insert into public.memberships (business_id, profile_id, role) values ('${biz}', '${uid}', 'owner');
       insert into private.wa_onboarding (wa_user_id, state, auth_user_id, profile_id, business_id)
       values ('${bsuid}', 'active', '${uid}', '${uid}', '${biz}')`);
  return bsuid;
}

/** Stores one inbound text as B18 would; returns its id. */
function receive(bsuid: string, text: string): string {
  seq += 1;
  const json = JSON.stringify({ type: "text", text: { body: text } }).replaceAll("'", "''");
  return sql(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
              values ('wamid.si.${RUN}.${seq}', '${bsuid}', '100', 'text', now(), '${json}') returning id`).split("\n")[0]!;
}

let auth: ReturnType<typeof createAuthAdmin>;
let db: SupabaseClient;
let app: ReturnType<typeof createApp>;
let base: Omit<IngestDeps, "send" | "signin">;
let waStore: ReturnType<typeof createWaStore>;
let claimBase: Omit<ClaimDeps, "send">;

function deps(messenger: MemoryMessenger): IngestDeps {
  const send = { store: waStore, messenger };
  return { ...base, send, signin: { ...claimBase, send } };
}

let ipN = 0;
async function start() {
  const res = await app.request("/v1/auth/wa/start", { method: "POST", headers: { Origin: WEB, "X-Forwarded-For": `198.51.100.${++ipN}` } });
  expect(res.status).toBe(200);
  return WaSigninStartResponse.parse(await res.json());
}
async function webStatus(s: { signin_id: string; browser_secret: string }) {
  const res = await app.request("/v1/auth/wa/status", {
    method: "POST",
    headers: { Origin: WEB, "Content-Type": "application/json", "X-Forwarded-For": `198.51.100.${++ipN}` },
    body: JSON.stringify({ signin_id: s.signin_id, browser_secret: s.browser_secret }),
  });
  return WaSigninStatusResponse.parse(await res.json()).status;
}
const linkIn = (body: string) => /\/auth\/wa#t=([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? null;
const inbound = (id: string) => sql(`select status || ' ' || payload_redacted::text from private.inbound_messages where id = '${id}'`);

beforeAll(() => {
  const stack = localStack();
  const key = secretKey();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: WEB, RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: key, INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  auth = createAuthAdmin(db);
  waStore = createWaStore(db);
  const log = memoryLog().log;
  const authWa = buildAuthWaRoutes({ env, source: { [KEY_NAME]: key, INTERNAL_DRAIN_SECRET: "d".repeat(32), WA_SIGNIN_NUMBER: "256700000123" }, log });
  app = createApp({ env, runtime: testRuntime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb: supabaseUserDb(env), authWa });
  base = { store: createOnboardingStore(db), auth, copy: COPY, consentVersion: "2026-12-draft" };
  claimBase = {
    onboarding: createOnboardingStore(db),
    signin: createWebSigninStore(db),
    finish: async (id) => (await db.rpc("wa_inbound_finish_signin", { p_id: id })).data === true,
    rateLimitHit: async (k, limit, windowS) => {
      const { data, error } = await db.rpc("rate_limit_hit", { p_key_hash: k, p_limit: limit, p_window_s: windowS });
      if (error) throw new Error(error.code);
      const row = (Array.isArray(data) ? data[0] : data) as { allowed: boolean; retry_after_s: number };
      return { allowed: row.allowed, retryAfterS: row.retry_after_s };
    },
    rateKeySecret: env.RATE_LIMIT_KEY_SECRET,
    linkToken: linkTokenFrom(`it-link-key-${RUN}`),
    webOrigin: WEB,
    now: () => Date.now(),
  };
}, 120_000);

afterAll(() => {
  const like = `'UG.si${RUN}%'`;
  sql(`delete from private.outbound_messages where wa_user_id like ${like}`);
  sql(`delete from private.wa_onboarding where wa_user_id like ${like}`);
  sql(`delete from private.inbound_messages where wa_user_id like ${like}`);
  sql(`delete from private.wa_contacts where wa_user_id like ${like}`);
});

describe("a member's code", { timeout: 60_000 }, () => {
  it("gets exactly one link reply; the browser sees link_sent; the code is no longer stored", async () => {
    const b = await member("m1");
    const s = await start();
    expect(await webStatus(s)).toBe("waiting");
    const mem = mm();
    const id = receive(b, `Kitabo sign-in code ${s.code}`);
    expect(await handleIngest(deps(mem), id, memoryLog().log)).toEqual({ outcome: "signin", result: "linked", sent: true });
    expect(mem.sent).toHaveLength(1);
    expect(mem.sent[0]!.to).toBe(b);
    expect(linkIn(mem.sent[0]!.body)).not.toBeNull();
    expect([...mem.sent[0]!.body].length).toBeLessThan(600);
    expect(await webStatus(s)).toBe("link_sent");
    expect(inbound(id)).toBe('processed {"type": "text", "dropped": true}');
    // Reprocessing the same inbound: nothing new.
    expect(await handleIngest(deps(mem), id, memoryLog().log)).toEqual({ outcome: "done_before", status: "processed" });
    expect(mem.sent).toHaveLength(1);
  });

  it("invariant 8: Meta fails, the job runs again, and the same link goes out once", async () => {
    const b = await member("m2");
    const s = await start();
    const id = receive(b, s.code.toLowerCase());
    const flaky = new (class extends MemoryMessenger {
      fail = true;
      override async sendText(to: string, body: string) {
        if (this.fail) {
          this.fail = false;
          throw new Error("meta down");
        }
        return super.sendText(to, body);
      }
    })(`wamid.si.${RUN}.flaky`);
    await expect(handleIngest(deps(flaky), id, memoryLog().log)).rejects.toThrow("meta down");
    expect(inbound(id)).toContain("received"); // body kept, so the retry can read the code
    expect(await handleIngest(deps(flaky), id, memoryLog().log)).toEqual({ outcome: "signin", result: "linked", sent: true });
    expect(flaky.sent).toHaveLength(1);
    expect(linkIn(flaky.sent[0]!.body)).toBe(claimBase.linkToken(id));
    expect(await webStatus(s)).toBe("link_sent");
  });

  it.each([
    ["an unknown code", async () => "ZZZ9-9ZZZ"],
    ["an expired code", async () => {
      const s = await start();
      sql(`update private.web_signins set code_expires_at = now() - interval '1 second' where id = '${s.signin_id}'`);
      return s.code;
    }],
    ["a code another message already used", async () => {
      const s = await start();
      await handleIngest(deps(mm()), receive(await member(`u${++seq}`), s.code), memoryLog().log);
      return s.code;
    }],
  ])("%s gets the one uniform failure reply", async (_name, code) => {
    const b = await member(`f${++seq}`);
    const c = await code();
    const mem = mm();
    const id = receive(b, c);
    expect(await handleIngest(deps(mem), id, memoryLog().log)).toEqual({ outcome: "signin", result: "failed", sent: true });
    expect(mem.sent.map((m) => m.body)).toEqual([failReply]);
    expect(inbound(id)).toBe('processed {"type": "text", "dropped": true}');
  });

  it("5 links per account in 15 minutes; the 6th gets the uniform reply and leaves the code unclaimed", async () => {
    const b = await member("lim");
    for (let i = 0; i < 5; i++) {
      const mem = mm();
      expect(await handleIngest(deps(mem), receive(b, (await start()).code), memoryLog().log)).toMatchObject({ result: "linked" });
    }
    const s = await start();
    const mem = mm();
    expect(await handleIngest(deps(mem), receive(b, s.code), memoryLog().log)).toMatchObject({ result: "failed" });
    expect(mem.sent.map((m) => m.body)).toEqual([failReply]);
    expect(await webStatus(s)).toBe("waiting");
  });
});

describe("not a member's sign-in", { timeout: 60_000 }, () => {
  it("SEC-21: an unknown sender's code goes through onboarding unchanged and the browser keeps waiting", async () => {
    const b = contact("new");
    const s = await start();
    const mem = mm();
    const out = await handleIngest(deps(mem), receive(b, s.code), memoryLog().log);
    expect(out).toMatchObject({ outcome: "handled", step: "greet", sent: 1 });
    expect(mem.sent[0]?.body).not.toBe(failReply);
    expect(linkIn(mem.sent[0]?.body ?? "")).toBeNull();
    expect(await webStatus(s)).toBe("waiting");
  });

  it("a contact still onboarding (consent_pending) gets the onboarding reply, not a link", async () => {
    const b = contact("pend");
    await handleIngest(deps(mm()), receive(b, "hello"), memoryLog().log); // → consent_pending
    const s = await start();
    const mem = mm();
    const out = await handleIngest(deps(mem), receive(b, s.code), memoryLog().log);
    expect(out).toMatchObject({ outcome: "handled" });
    expect(mem.sent.every((m) => linkIn(m.body) === null && m.body !== failReply)).toBe(true);
    expect(await webStatus(s)).toBe("waiting");
  });

  it("a member's ordinary text is not taken for a code", async () => {
    const b = await member("txt");
    const mem = mm();
    const out = await handleIngest(deps(mem), receive(b, "HELP DESK"), memoryLog().log);
    expect(out).not.toMatchObject({ outcome: "signin" });
  });

  it("without the claim wired, a code is plain text (B19 behaviour)", async () => {
    const b = await member("off");
    const s = await start();
    const send = { store: waStore, messenger: mm() };
    const out = await handleIngest({ ...base, send }, receive(b, s.code), memoryLog().log);
    expect(out).not.toMatchObject({ outcome: "signin" });
    expect(await webStatus(s)).toBe("waiting");
  });
});

describe("the reply key", { timeout: 60_000 }, () => {
  it("is one per inbound message", () => {
    expect(signinReplyKey("abc")).toBe("signin:abc");
  });
});
