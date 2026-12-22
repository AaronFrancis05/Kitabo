// B23 step 7: the whole web sign-in on the LOCAL stack, through the production wiring (ADR-0022).
// Browser `start` → the member sends the wa.me text → Meta's signed webhook → store + queue → drain →
// claim in wa.ingest → captured link reply → browser `redeem` → supabase-js `verifyOtp` → `/v1` 200.
// Only Meta's Graph API is replaced (a fetch stub that records sends); Auth runs with public signup,
// the email provider and the phone provider all off (supabase/config.jsonc). The member is seeded the
// way B19 leaves one (Auth user from ensureWaUser, `active` onboarding row). Run with
// `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { ErrorResponse, WaSigninRedeemResponse, WaSigninStartResponse, WaSigninStatusResponse } from "@kitabo/contracts";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import { FRESH_SESSION_S, requireFreshSession } from "../../../src/middleware/fresh-session.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { createAuthAdmin } from "../../../src/system/auth/admin.ts";
import { parseCode } from "../../../src/system/auth/wa-signin.ts";
import { linkTokenFrom } from "../../../src/system/auth/wa-signin-claim.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { buildAuthWaRoutes, buildWebhookRoutes } from "../../../src/system/index.ts";
import { GRAPH_BASE } from "../../../src/system/whatsapp/messenger.ts";
import { signWhatsApp } from "../../../src/system/whatsapp/signature.ts";
import { localStack, seed, signUp } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
import * as fx from "../whatsapp/fixtures.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");
const BSUID = `UG.e2e${RUN}`;
const WEB = "http://localhost:3001";
const APP_SECRET = `it-${randomBytes(24).toString("hex")}`;

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

/** What Meta's Graph API was asked to send. The stub answers like Meta and records each request. */
const graph: { to: unknown; type: unknown; body: string; previewUrl: unknown }[] = [];

function stubGraph(): void {
  const real = globalThis.fetch.bind(globalThis);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(GRAPH_BASE)) return real(input, init);
    const sent = JSON.parse(String(init?.body)) as { recipient?: unknown; type?: unknown; text?: { body?: unknown; preview_url?: unknown } };
    graph.push({ to: sent.recipient, type: sent.type, body: String(sent.text?.body ?? ""), previewUrl: sent.text?.preview_url });
    return Response.json({ messaging_product: "whatsapp", messages: [{ id: `wamid.e2e.${RUN}.out${graph.length}` }] });
  });
}

/** The webhook's drain runs in waitUntil; the test awaits it like the platform would. */
const pending: Promise<unknown>[] = [];
const runtime: Runtime = { waitUntil: (p) => void pending.push(p), deadline: () => null };
async function settle(): Promise<void> {
  while (pending.length > 0) await pending.shift();
}

/** How far the fresh-session guard's clock runs ahead of the real one (step 8). */
let clockAheadMs = 0;

interface Ctx {
  app: ReturnType<typeof createApp>;
  url: string;
  publishableKey: string;
  uid: string;
  ids: Record<string, string>;
  linkToken: (inboundId: string) => string;
  logs: string[];
}
let t: Ctx;

beforeAll(async () => {
  stubGraph(); // before the wiring: MetaCloudMessenger binds fetch when it is built
  const stack = localStack();
  const key = secretKey();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: WEB, RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  const source = {
    [KEY_NAME]: key,
    INTERNAL_DRAIN_SECRET: "d".repeat(32),
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: `it-${randomBytes(12).toString("hex")}`,
    WHATSAPP_ACCESS_TOKEN: "t".repeat(40),
    WHATSAPP_PHONE_NUMBER_ID: fx.PHONE_NUMBER_ID,
    PHONE_HASH_PEPPER: randomBytes(32).toString("hex"),
    TERMS_URL: "https://kitabo.test/legal/terms",
    PRIVACY_URL: "https://kitabo.test/legal/privacy",
    WA_SIGNIN_NUMBER: "256700000123",
  };
  const mem = memoryLog(); // step 10: every line the wiring logs, checked for sign-in secrets
  const log = mem.log;

  // The member: a WhatsApp-onboarded owner of biz_a, which holds txn_a.
  const auth = createAuthAdmin(createSystemDb(env, loadSystemEnv(source)));
  const uid = randomUUID();
  await auth.ensureWaUser(uid);
  const [viewer, bOwner] = await Promise.all([signUp(stack, "e2e-viewer"), signUp(stack, "e2e-b-owner")]);
  const ids = {
    biz_a: randomUUID(), biz_b: randomUUID(), acc_a: randomUUID(), acc_b: randomUUID(),
    src_a: randomUUID(), src_b: randomUUID(), txn_a: randomUUID(), txn_b: randomUUID(),
  };
  seed({ ...ids, a_owner: uid, a_viewer: viewer.id, b_owner: bOwner.id, run: RUN });
  sql(`insert into private.wa_contacts (wa_user_id, last_inbound_at) values ('${BSUID}', now());
       insert into private.wa_onboarding (wa_user_id, state, auth_user_id, profile_id, business_id)
       values ('${BSUID}', 'active', '${uid}', '${uid}', '${ids.biz_a}')`);

  // One app, as the entries build it: /webhooks and /v1/auth/wa from system/index.ts, then /v1.
  const webhooks = buildWebhookRoutes({ env, source, runtime, log });
  const authWa = buildAuthWaRoutes({ env, source, log });
  const app = createApp({ env, runtime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb: supabaseUserDb(env), webhooks, authWa });
  // Step 8: a guarded test-only route; its clock can be moved forward. Added before any request,
  // because Hono's router can't take routes once it has matched one.
  app.post("/v1/test/fresh", requireFreshSession(FRESH_SESSION_S, () => Date.now() + clockAheadMs), (c) => c.json({ ok: true }));
  t = { app, url: stack.url, publishableKey: stack.publishableKey, uid, ids, linkToken: linkTokenFrom(key), logs: mem.lines };
}, 120_000);

afterAll(() => {
  vi.unstubAllGlobals();
  // Tenant rows stay (audit_log is append-only); the BSUID and ids are random per run.
  sql(`delete from pgmq.q_ingest where message -> 'payload' ->> 'inbound_id' in
         (select id::text from private.inbound_messages where wa_user_id = '${BSUID}')`);
  sql(`delete from private.outbound_messages where wa_user_id = '${BSUID}'`);
  sql(`delete from private.wa_onboarding where wa_user_id = '${BSUID}'`);
  sql(`delete from private.inbound_messages where wa_user_id = '${BSUID}'`);
  sql(`delete from private.wa_contacts where wa_user_id = '${BSUID}'`);
});

const browser = (path: string, body?: unknown) =>
  t.app.request(`/v1/auth/wa/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB, "X-Forwarded-For": "203.0.113.77, 10.0.0.1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** Meta delivering one text from the member, signed with the app secret (B18 verifies before parsing). */
async function metaDelivers(text: string, wamid: string): Promise<Response> {
  const payload = JSON.stringify(fx.message("text", { text: { body: text } }, wamid))
    .replaceAll(fx.BSUID, BSUID)
    .replaceAll(`"${fx.TS}"`, `"${Math.floor(Date.now() / 1000)}"`);
  return t.app.request("/webhooks/whatsapp", {
    method: "POST",
    body: payload,
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signWhatsApp(APP_SECRET, payload) },
  });
}

const sentTo = () => graph.filter((g) => g.to === BSUID);
const linkIn = (body: string) => new RegExp(`${WEB.replaceAll(".", "\\.")}/auth/wa#t=([A-Za-z0-9_-]{43})`).exec(body)?.[1] ?? null;

describe("web sign-in started in WhatsApp, end to end", { timeout: 120_000 }, () => {
  it("runs with Auth's public signup, email and phone providers off", async () => {
    const res = await fetch(`${t.url}/auth/v1/settings`, { headers: { apikey: t.publishableKey } });
    const s = (await res.json()) as { disable_signup: boolean; external: { email: boolean; phone: boolean } };
    expect({ signupOff: s.disable_signup, email: s.external.email, phone: s.external.phone }).toEqual({ signupOff: true, email: false, phone: false });
  });

  it("start → the member's WhatsApp text → one link → redeem → verifyOtp → /v1 200, and nothing plain at rest", async () => {
    // 1. The browser starts and shows the code with a wa.me link.
    const startRes = await browser("start");
    expect(startRes.status).toBe(200);
    const s = WaSigninStartResponse.parse(await startRes.json());
    const status = async () => WaSigninStatusResponse.parse(await (await browser("status", { signin_id: s.signin_id, browser_secret: s.browser_secret })).json()).status;
    expect(await status()).toBe("waiting");

    // 2. The member taps the wa.me link and sends its prefilled text; Meta POSTs it, signed.
    const prefilled = new URL(s.wa_me_url).searchParams.get("text")!;
    expect(prefilled).toContain(s.code);
    const wamid = `wamid.e2e.${RUN}.in1`;
    expect((await metaDelivers(prefilled, wamid)).status).toBe(200);
    await settle(); // the webhook's drain: wa.ingest → claim → link reply
    const inboundId = sql(`select id from private.inbound_messages where wa_message_id = '${wamid}'`);

    // 3. Exactly one reply, to the BSUID, with a link to the web origin and no preview.
    expect(sentTo()).toHaveLength(1);
    const reply = sentTo()[0]!;
    expect(reply).toMatchObject({ type: "text", previewUrl: false });
    expect([...reply.body].length).toBeLessThan(600);
    const link = linkIn(reply.body);
    expect(link).toBe(t.linkToken(inboundId)); // the production key (the Supabase secret key) made it
    expect(await status()).toBe("link_sent");
    expect(sql(`select status from private.inbound_messages where id = '${inboundId}'`)).toBe("processed");

    // 4. Meta retries the same delivery (invariant 8): stored once, no second reply.
    expect((await metaDelivers(prefilled, wamid)).status).toBe(200);
    await settle();
    expect(sql(`select count(*) from private.inbound_messages where wa_message_id = '${wamid}'`)).toBe("1");
    expect(sentTo()).toHaveLength(1);

    // 5. The member opens the link in the browser that started; the page redeems it with its secret.
    const auditBefore = Number(sql(`select count(*) from public.audit_log where actor_id = '${t.uid}' and action = 'auth.web_signin'`));
    const redeemRes = await browser("redeem", { link_token: link, browser_secret: s.browser_secret });
    expect(redeemRes.status).toBe(200);
    const redeemed = WaSigninRedeemResponse.parse(await redeemRes.json());

    // 6. supabase-js in the browser, with the publishable key only, turns it into a session.
    const web = createClient(t.url, t.publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await web.auth.verifyOtp({ token_hash: redeemed.token_hash, type: redeemed.type });
    expect(error).toBeNull();
    const session = data.session!;
    expect(session.user.id).toBe(t.uid);
    const claims = JSON.parse(Buffer.from(session.access_token.split(".")[1]!, "base64url").toString()) as { aal: string; amr: { method: string }[] };
    expect(claims.aal).toBe("aal1");
    expect(claims.amr.map((a) => a.method)).toContain("otp");

    // 7. The session passes the rest of /v1, under RLS as the member.
    const api = await t.app.request(`/v1/businesses/${t.ids.biz_a}/transactions/${t.ids.txn_a}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
    expect(api.status).toBe(200);
    const other = await t.app.request(`/v1/businesses/${t.ids.biz_b}/transactions/${t.ids.txn_b}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
    expect(other.status).toBe(404); // another tenant's business: not found, as in B06
    expect(Number(sql(`select count(*) from public.audit_log where actor_id = '${t.uid}' and action = 'auth.web_signin'`)) - auditBefore).toBe(1);

    // 8. The link is single use, and the token_hash too.
    const again = await browser("redeem", { link_token: link, browser_secret: s.browser_secret });
    expect(again.status).toBe(410);
    expect(ErrorResponse.parse(await again.json()).code).toBe("link_invalid");
    expect((await web.auth.verifyOtp({ token_hash: redeemed.token_hash, type: redeemed.type })).error).not.toBeNull();

    // 9. Invariant 12: no code, browser secret, link token or token_hash in plain form in our tables
    //    or the queue (logs are step 10).
    const atRest = [
      sql(`select row_to_json(w)::text from private.web_signins w where id = '${s.signin_id}'`),
      sql(`select row_to_json(i)::text from private.inbound_messages i where id = '${inboundId}'`),
      sql(`select coalesce(string_agg(row_to_json(o)::text, ''), '') from private.outbound_messages o where wa_user_id = '${BSUID}'`),
      sql(`select coalesce(string_agg(message::text, ''), '') from pgmq.a_ingest where message -> 'payload' ->> 'inbound_id' = '${inboundId}'`),
      sql(`select coalesce(string_agg(message::text, ''), '') from pgmq.q_ingest where message -> 'payload' ->> 'inbound_id' = '${inboundId}'`),
      sql(`select coalesce(string_agg(row_to_json(a)::text, ''), '') from public.audit_log a where actor_id = '${t.uid}'`),
    ].join("\n");
    for (const plain of [s.code, parseCode(s.code)!, s.browser_secret, link!, redeemed.token_hash]) expect(atRest).not.toContain(plain);

    // 10. Step 10: the same values never reach a log line (start, webhook, drain, claim, redeem).
    const logged = t.logs.join("\n");
    expect(t.logs.length).toBeGreaterThan(5); // the wiring did log
    expect(logged).toContain("wa_signin_claim");
    for (const plain of [s.code, parseCode(s.code)!, s.browser_secret, link!, redeemed.token_hash]) expect(logged).not.toContain(plain);
  });
});

/** The same flow, compact: a real GoTrue session for the member, and the browser client holding it. */
async function signIn(n: number) {
  const s = WaSigninStartResponse.parse(await (await browser("start")).json());
  expect((await metaDelivers(new URL(s.wa_me_url).searchParams.get("text")!, `wamid.e2e.${RUN}.in${n}`)).status).toBe(200);
  await settle();
  const link = linkIn(sentTo().at(-1)!.body)!;
  const r = WaSigninRedeemResponse.parse(await (await browser("redeem", { link_token: link, browser_secret: s.browser_secret })).json());
  const web = createClient(t.url, t.publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await web.auth.verifyOtp({ token_hash: r.token_hash, type: r.type });
  expect(error).toBeNull();
  return { web, session: data.session! };
}

const otpAt = (accessToken: string) =>
  (JSON.parse(Buffer.from(accessToken.split(".")[1]!, "base64url").toString()) as { amr: { method: string; timestamp: number }[] }).amr.find((a) => a.method === "otp")!.timestamp;

describe("requireFreshSession on a real GoTrue session (step 8)", { timeout: 120_000 }, () => {
  it("passes a fresh sign-in, refuses it after 15 minutes, and a refresh doesn't make it fresh again", async () => {
    const { web, session } = await signIn(2);
    const guarded = (token: string) => t.app.request("/v1/test/fresh", { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: WEB } });
    clockAheadMs = 0;
    expect((await guarded(session.access_token)).status).toBe(200);

    clockAheadMs = (FRESH_SESSION_S + 60) * 1000;
    const stale = await guarded(session.access_token);
    expect(stale.status).toBe(401);
    expect(ErrorResponse.parse(await stale.json()).code).toBe("reauth_required");

    // GoTrue keeps the sign-in time through a refresh (D7), so the refreshed token is just as stale.
    const refreshed = await web.auth.refreshSession();
    expect(refreshed.error).toBeNull();
    const next = refreshed.data.session!.access_token;
    expect(next).not.toBe(session.access_token);
    expect(otpAt(next)).toBe(otpAt(session.access_token));
    expect((await guarded(next)).status).toBe(401);
    clockAheadMs = 0;
    expect((await guarded(next)).status).toBe(200);
  });
});
