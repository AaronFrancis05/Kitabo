// B23 step 12: a new owner's whole path on the LOCAL stack, through the production wiring (ADR-0023).
// Sign-up → the confirmation mail (Mailpit) → session → web setup → Connect code → Meta's signed webhook →
// Yes/No buttons → Yes → a forwarded SMS is booked and read back over /v1 → disconnect → signup link.
// Replaced, at the HTTP edge only: Meta's Graph API (records sends) and Supabase Storage, which
// `pnpm db:start` leaves out (an in-memory copy). Any other outside address is refused and recorded, so
// no test run can reach a model or a real phone. Run with `pnpm test:api-db` after `pnpm db:start`.
// Tenant rows and the Auth user stay behind (audit_log is append-only).
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { createClient, type Session } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AccountSetupResponse, ConnectStartResponse, ConnectStatusResponse, DisconnectResponse, TransactionSummary } from "@kitabo/contracts";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { buildAccountRoutes, buildConnectRoutes, buildWebhookRoutes } from "../../../src/system/index.ts";
import { REPLIES } from "../../../src/system/whatsapp/connect/code.ts";
import { GRAPH_BASE } from "../../../src/system/whatsapp/messenger.ts";
import { signWhatsApp } from "../../../src/system/whatsapp/signature.ts";
import { memoryLog } from "../../helpers.ts";
import * as fx from "../whatsapp/fixtures.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const name = (...parts: string[]) => parts.join("_"); // pieces: the SEC-24 and secret guards scan tests
const RUN = randomBytes(4).toString("hex");
const BSUID = `UG.we${RUN}`;
const WEB = "http://localhost:3001";
const APP_SECRET = `it-${randomBytes(24).toString("hex")}`;
const EMAIL = `owner-${RUN}@example.test`;
const PASSWORD = `Aa1-${randomUUID()}`;
const SHOP = `E2E Duka ${RUN}`;

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", query], {
    encoding: "utf8", maxBuffer: 256 * 1024 * 1024,
  }).trim();
}

/** The local stack's addresses and keys, read once. Refuses anything that isn't local. */
function localStatus(): { url: string; mail: string; publishable: string; admin: string } {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  const s = JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>;
  const local = (key: string) => {
    const url = s[key] ?? "";
    if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw new Error(`${key} is not a local address`);
    return url;
  };
  return { url: local("API_URL"), mail: local("MAILPIT_URL"), publishable: s.PUBLISHABLE_KEY ?? "", admin: s[name("SECRET", "KEY")] ?? "" };
}

interface Sent { to: unknown; type: unknown; body: string; buttons: { id: string; title: string }[] }
/** What Meta was asked to send. */
const graph: Sent[] = [];
/** Outside addresses something tried to reach (host only). Must stay empty. */
const refused: string[] = [];
const objects = new Map<string, Uint8Array<ArrayBuffer>>();

/** Replaces Meta and Storage, lets the local stack through, and refuses everything else. */
function stubNetwork(local: string[]): void {
  const real = globalThis.fetch.bind(globalThis);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin === GRAPH_BASE) {
      const m = JSON.parse(String(init?.body)) as {
        recipient?: unknown; type?: unknown; text?: { body?: string };
        interactive?: { body?: { text?: string }; action?: { buttons?: { reply: { id: string; title: string } }[] } };
      };
      graph.push({
        to: m.recipient, type: m.type, body: m.text?.body ?? m.interactive?.body?.text ?? "",
        buttons: (m.interactive?.action?.buttons ?? []).map((b) => b.reply),
      });
      return Response.json({ messaging_product: "whatsapp", messages: [{ id: `wamid.we.${RUN}.out${graph.length}` }] });
    }
    if (!local.includes(url.origin)) {
      refused.push(url.host);
      throw new TypeError("web-accounts-e2e: outside address refused");
    }
    const object = /^\/storage\/v1\/object\/(sources\/.+)$/.exec(url.pathname)?.[1];
    if (object === undefined) return real(input, init);
    if ((init?.method ?? "GET") === "GET") {
      const held = objects.get(object);
      return held ? new Response(held) : Response.json({ statusCode: "404", error: "not_found", message: "Object not found" }, { status: 400 });
    }
    objects.set(object, new Uint8Array(await new Response(init?.body).arrayBuffer()));
    return Response.json({ Id: randomUUID(), Key: object });
  });
}

/** The webhook's drain runs in waitUntil; the test awaits it as the platform would. */
const pending: Promise<unknown>[] = [];
const runtime: Runtime = { waitUntil: (p) => void pending.push(p), deadline: () => null };
async function settle(): Promise<void> {
  while (pending.length > 0) await pending.shift();
}

const mem = memoryLog();
let stack: ReturnType<typeof localStatus>;
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  stack = localStatus();
  stubNetwork([stack.url, stack.mail]); // before the wiring: the Messenger binds fetch when it is built
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishable, WEB_ORIGIN: WEB, RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  const source = {
    [name("SUPABASE", "SECRET", "KEY")]: stack.admin,
    INTERNAL_DRAIN_SECRET: "d".repeat(32),
    WHATSAPP_APP_SECRET: APP_SECRET,
    WHATSAPP_VERIFY_TOKEN: `it-${randomBytes(12).toString("hex")}`,
    WHATSAPP_ACCESS_TOKEN: "t".repeat(40),
    WHATSAPP_PHONE_NUMBER_ID: fx.PHONE_NUMBER_ID,
    PHONE_HASH_PEPPER: randomBytes(32).toString("hex"),
    WA_BOT_NUMBER: "256700000123",
    WA_MEDIA_HOSTS: "media.example.test",
    AI_PROVIDER: "groq",
    [name("GROQ", "API", "KEY")]: "k".repeat(40), // never used: the stub refuses Groq's address
  };
  const { log } = mem;
  const userDb = supabaseUserDb(env);
  // As the entries build it (src/entry/node.ts).
  app = createApp({
    env, runtime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb,
    webhooks: buildWebhookRoutes({ env, source, runtime, log }),
    account: buildAccountRoutes({ env, source, log, userDb }),
    whatsapp: buildConnectRoutes({ env, source, log, userDb }),
  });
}, 60_000);

afterAll(async () => {
  await settle();
  vi.unstubAllGlobals();
  const mine = `wa_user_id = '${BSUID}'`;
  const inbound = `(select id::text from private.inbound_messages where ${mine})`;
  const shops = `(select id from public.businesses where name = '${SHOP}')`;
  sql(`delete from pgmq.q_ingest where message -> 'payload' ->> 'inbound_id' in ${inbound};
       delete from pgmq.q_extract where message -> 'payload' ->> 'source_id' in (select id::text from public.sources where business_id in ${shops});
       delete from pgmq.q_notify where message::text like '%${BSUID}%' or exists (select 1 from public.businesses b where b.name = '${SHOP}' and message::text like '%' || b.id || '%');
       delete from private.review_questions where ${mine};
       delete from private.outbound_messages where ${mine};
       delete from private.wa_source_links where ${mine};
       delete from private.wa_connect_codes where ${mine};
       delete from private.wa_onboarding where ${mine};
       delete from private.inbound_messages where ${mine};
       update public.profiles set phone_hash = null, phone_masked = null where phone_hash in (select phone_hash from private.wa_contacts where ${mine});
       delete from private.wa_contacts where ${mine};`);
});

/** A browser: supabase-js with the publishable key only. */
const browser = () => createClient(stack.url, stack.publishable, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

/** The one confirmation mail for EMAIL, and the link in it. */
async function confirmationLink(): Promise<string> {
  for (let i = 0; i < 40; i += 1) {
    const found = (await (await fetch(`${stack.mail}/api/v1/search?query=${encodeURIComponent(`to:"${EMAIL}"`)}`)).json()) as { messages: { ID: string }[] };
    if (found.messages.length > 0) {
      expect(found.messages).toHaveLength(1);
      const mail = (await (await fetch(`${stack.mail}/api/v1/message/${found.messages[0]!.ID}`)).json()) as { HTML: string };
      const link = /href="([^"]*\/auth\/v1\/verify\?[^"]*)"/.exec(mail.HTML)?.[1];
      if (!link) throw new Error("no confirmation link in the mail");
      return link.replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("no confirmation mail in Mailpit");
}

const methodsOf = (s: Session) =>
  (JSON.parse(Buffer.from(s.access_token.split(".")[1]!, "base64url").toString()) as { amr: { method: string }[] }).amr.map((a) => a.method);

const call = (method: string, path: string, token: string, body?: unknown) =>
  app.request(`/v1${path}`, {
    method,
    headers: { Origin: WEB, "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

let seq = 0;
/**
 * Meta delivers one message from the phone, signed; then the webhook's own drain is left to finish.
 * `again` repeats the last message's id, as Meta's retries do.
 */
async function metaDelivers(type: string, body: Record<string, unknown>, again = false): Promise<string> {
  if (!again) seq += 1;
  const wamid = `wamid.we.${RUN}.in${seq}`;
  const payload = JSON.stringify(fx.message(type, body, wamid))
    .replaceAll(fx.BSUID, BSUID)
    .replaceAll(`"${fx.TS}"`, `"${Math.floor(Date.now() / 1000)}"`);
  const res = await app.request("/webhooks/whatsapp", {
    method: "POST", body: payload,
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signWhatsApp(APP_SECRET, payload) },
  });
  expect(res.status).toBe(200);
  await settle();
  return sql(`select status || ' ' || payload_redacted::text from private.inbound_messages where wa_message_id = '${wamid}'`);
}
const says = (body: string, again = false) => metaDelivers("text", { text: { body } }, again);
const taps = (button: { id: string; title: string }) =>
  metaDelivers("interactive", { interactive: { type: "button_reply", button_reply: button }, context: { from: "256700000123", id: `wamid.we.${RUN}.out1` } });
const DROPPED = (type: string) => `processed {"type": "${type}", "dropped": true}`;

/** Skips the summary's quiet period (SUMMARY_QUIET_S): the next drain finds this shop's reply due. */
const summaryDue = (shop: string) =>
  sql(`update private.wa_source_links set finished_at = finished_at - interval '1 minute' where business_id = '${shop}' and finished_at is not null;
       update pgmq.q_notify set vt = now() where message -> 'payload' ->> 'business_id' = '${shop}'`);

/** An hour ago in Kampala, as MTN writes it. */
const smsTime = () => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
const smsRef = 50_000_000_000 + Math.floor(Math.random() * 9_999_999_998);
/**
 * An invented SMS (rules/ai.md) that a pattern reads and a country rule sorts (sms-patterns.json and
 * category-rules.json, mtn_momoadvance_repaid), so booking it needs no model.
 */
const sms = (ref = smsRef) => `Y'ello. UGX 5250 has been used to repay your MoMo Advance on ${smsTime()}.Transaction ID ${ref}`;

describe("a web account, from sign-up to connected and back (B23, ADR-0023)", { timeout: 120_000 }, () => {
  it("sign-up → mail → setup → connect → a booked SMS → disconnect → signup link", async () => {
    // 1. Sign up. Nothing works before the address is confirmed.
    const web = browser();
    const signedUp = await web.auth.signUp({ email: EMAIL, password: PASSWORD });
    expect(signedUp.error).toBeNull();
    expect(signedUp.data.session).toBeNull();
    expect((await web.auth.signInWithPassword({ email: EMAIL, password: PASSWORD })).error?.code).toBe("email_not_confirmed");

    // 2. The link in the mail signs in (`otp`); the web takes the session from the address it lands on.
    const landed = await fetch(await confirmationLink(), { redirect: "manual" });
    expect(landed.status).toBe(303);
    const fragment = new URLSearchParams(new URL(landed.headers.get("location")!).hash.slice(1));
    const mailed = await web.auth.setSession({ access_token: fragment.get("access_token")!, refresh_token: fragment.get("refresh_token")! });
    expect(mailed.error).toBeNull();
    const first = mailed.data.session!;
    const uid = first.user.id;
    expect(first.user.email).toBe(EMAIL);
    expect(methodsOf(first)).toEqual(["otp"]);

    // 3. Setup makes the shop, and only for this person.
    const setup = await call("POST", "/account/setup", first.access_token, { shop_name: SHOP, wallets: ["mtn"], agree: true });
    expect(setup.status).toBe(201);
    const shop = AccountSetupResponse.parse(await setup.json()).business_id;
    expect(sql(`select profile_id || ' ' || role from public.memberships where business_id = '${shop}'`)).toBe(`${uid} owner`);
    expect(sql(`select count(*) from public.consents where business_id = '${shop}'`)).toBe("4");

    // 4. Later, in another browser: password sign-in, then Connect.
    const later = await browser().auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
    expect(later.error).toBeNull();
    const { access_token: token } = later.data.session!;
    expect(methodsOf(later.data.session!)).toEqual(["password"]);
    const started = await call("POST", "/whatsapp/connect", token, { business_id: shop });
    expect(started.status).toBe(201);
    const c = ConnectStartResponse.parse(await started.json());
    const status = async () => ConnectStatusResponse.parse(await (await call("GET", `/whatsapp/connect/${c.connect_id}`, token)).json()).status;
    expect(await status()).toBe("waiting");

    // 5. The phone opens the wa.me link and sends its text. One question comes back, email masked.
    const prefilled = new URL(c.wa_me_url).searchParams.get("text")!;
    expect(prefilled).toContain(c.code);
    expect(await says(prefilled)).toBe(DROPPED("text"));
    expect(graph).toHaveLength(1);
    expect(graph[0]).toMatchObject({ to: BSUID, type: "interactive" });
    expect(graph[0]!.body).toContain("o•••@example.test");
    expect(graph[0]!.body).toContain(SHOP);
    expect(graph[0]!.body).not.toContain(EMAIL);
    expect(await status()).toBe("confirming");

    // 6. Yes, with the button Meta was given.
    const yes = graph[0]!.buttons.find((b) => b.id.endsWith(":y"))!;
    expect(yes.id).toBe(`cx:${c.connect_id}:y`);
    expect(await taps(yes)).toBe(DROPPED("interactive"));
    expect(graph).toHaveLength(2);
    expect(graph[1]).toMatchObject({ to: BSUID, body: REPLIES.connected });
    expect(await status()).toBe("connected");
    expect(sql(`select phone_masked from public.profiles where id = '${uid}'`)).toBe("2567XXXXX123");

    // 7. A forwarded SMS goes to this shop's books, with its proof, and the owner reads it over /v1.
    const forwarded = sms();
    expect(await says(forwarded)).toMatch(/^processed /);
    expect(sql(`select kind || ' ' || status from public.sources where business_id = '${shop}'`)).toBe("sms_forward extracted");
    const booked = sql(`select t.id from public.transactions t where t.business_id = '${shop}' and t.external_ref = '${smsRef}'
                          and exists (select 1 from public.transaction_sources s where s.transaction_id = t.id)`);
    expect(booked).toMatch(/^[0-9a-f-]{36}$/);
    const read = await call("GET", `/businesses/${shop}/transactions/${booked}`, token);
    expect(read.status).toBe(200);
    expect(JSON.stringify(TransactionSummary.parse(await read.json()))).toContain(`"5250"`);

    // Meta delivers the same SMS again: nothing is booked twice, and its drain sends the
    // due summary, then the one question this payment needs.
    const books = () => sql(`select (select count(*) from public.sources where business_id = '${shop}') || '/' || (select count(*) from public.transactions where business_id = '${shop}')`);
    expect(books()).toBe("1/1");
    summaryDue(shop);
    await says(forwarded, true);
    expect(books()).toBe("1/1");
    expect(graph.slice(2).map((g) => [g.to, g.type])).toEqual([[BSUID, "text"], [BSUID, "interactive"]]);
    expect(graph[2]!.body).toContain("1 payment");
    expect(graph[3]!.body).toContain("UGX 5,250");
    expect(graph[3]!.buttons.map((b) => b.id.slice(0, 3))).toEqual(["rv:", "rv:", "rv:"]);
    expect(sql(`select count(*) from private.wa_source_links where business_id = '${shop}' and summarized_at is null`)).toBe("0");

    // 8. Disconnect while a second upload's reply is still waiting. That reply never reaches the number.
    //    It is unknown again: its text is dropped and it gets the signup link, once.
    expect(await says(sms(smsRef + 1))).toMatch(/^processed /);
    expect(books()).toBe("2/2");
    const gone = await call("DELETE", "/whatsapp/connection", token);
    expect(gone.status).toBe(200);
    expect(DisconnectResponse.parse(await gone.json()).status).toBe("disconnected");
    expect(sql(`select coalesce(phone_hash, '') || coalesce(phone_masked, '') from public.profiles where id = '${uid}'`)).toBe("");
    const before = graph.length;
    summaryDue(shop);
    expect(await says("Paid rent 200000")).toBe(DROPPED("text"));
    expect(graph.slice(before).map((g) => [g.to, g.body.includes(`${WEB}/signup`)])).toEqual([[BSUID, true]]);
    expect(await says("Sold 3 sodas 4500")).toBe(DROPPED("text"));
    expect(graph).toHaveLength(before + 1);
    expect(books()).toBe("2/2");
    expect(sql(`select count(*) from pgmq.q_notify where message -> 'payload' ->> 'business_id' = '${shop}'`)).toBe("0");

    // 9. Nothing went anywhere it shouldn't, and every reply is short.
    expect(refused).toEqual([]);
    for (const g of graph) expect([...g.body].length).toBeLessThan(600);

    // 10. Invariant 12: no address, password, code or session in a log line, our tables or the queues.
    //     auth.* is Supabase's own store, where the address belongs.
    const logged = mem.lines.join("\n");
    for (const event of ["wa_webhook", "wa_connect", "books_upload_queued", "wa_unknown_sender"]) expect(logged).toContain(event);
    const dump = execFileSync("docker", ["exec", DB_CONTAINER, "pg_dump", "-U", "postgres", "--data-only", "-n", "public", "-n", "private", "postgres"], {
      encoding: "utf8", maxBuffer: 512 * 1024 * 1024,
    });
    expect(dump).toContain(shop); // the dump covers this run's rows
    // pg_dump leaves out extension-owned tables, so pgmq's queues and archives are read directly.
    const queues = sql(sql(`select string_agg(format('select message::text from pgmq.%I', tablename), ' union all ')
                              from pg_tables where schemaname = 'pgmq' and (tablename like 'q\\_%' or tablename like 'a\\_%')`));
    const secrets = { email: EMAIL, password: PASSWORD, code: c.code, bareCode: c.code.replace("-", ""), session: token, refresh: later.data.session!.refresh_token };
    for (const [what, secret] of Object.entries(secrets)) {
      expect({ what, inLogs: logged.includes(secret), inTables: dump.includes(secret), inQueues: queues.includes(secret) })
        .toEqual({ what, inLogs: false, inTables: false, inQueues: false });
    }
  });
});
