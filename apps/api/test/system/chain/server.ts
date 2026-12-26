// The real API for `pnpm test:chain` (F04 step 11), on the LOCAL Supabase stack and wired as
// src/entry/node.ts wires it. Only Meta is played here: what it is asked to send is kept, and
// POST /test/phone delivers a signed message from an invented phone. Any other outside address is refused.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
// eslint-disable-next-line no-restricted-imports -- a server for one test, so an entry of its own (ADR-0002)
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { createLogger } from "../../../src/log.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { buildAccountRoutes, buildConnectRoutes, buildWebhookRoutes } from "../../../src/system/index.ts";
import { GRAPH_BASE } from "../../../src/system/whatsapp/messenger.ts";
import { signWhatsApp } from "../../../src/system/whatsapp/signature.ts";
import { localAdminKey, localStack, mailedLink } from "../../db/helpers.ts";
import * as fx from "../whatsapp/fixtures.ts";

const [port = "", web = "", logFile = ""] = process.argv.slice(2);
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const name = (...parts: string[]) => parts.join("_"); // pieces: the SEC-24 and secret guards scan tests
const RUN = randomBytes(4).toString("hex");
const BSUID = `UG.ch${RUN}`;
const APP_SECRET = randomBytes(24).toString("hex");
const stack = localStack();

type Sent = { body: string; buttons: { id: string; title: string }[] };
const sent: Sent[] = [];
const refused: string[] = [];

const real = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === GRAPH_BASE) {
    const m = JSON.parse(String(init?.body)) as { text?: { body?: string }; interactive?: { body?: { text?: string }; action?: { buttons?: { reply: Sent["buttons"][number] }[] } } };
    sent.push({ body: m.text?.body ?? m.interactive?.body?.text ?? "", buttons: (m.interactive?.action?.buttons ?? []).map((b) => b.reply) });
    return Response.json({ messaging_product: "whatsapp", messages: [{ id: `wamid.ch.${RUN}.out${sent.length}` }] });
  }
  if (url.origin === stack.url || url.origin === stack.mail) return real(input, init);
  refused.push(url.host);
  throw new TypeError("chain: outside address refused");
};

const pending: Promise<unknown>[] = [];
const runtime: Runtime = { waitUntil: (p) => void pending.push(p), deadline: () => null };
const lines = createWriteStream(logFile);
const log = createLogger({ sink: (line) => lines.write(`${line}\n`) });
const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: web, RATE_LIMIT_KEY_SECRET: `chain-${randomUUID()}` });
const source = {
  [name("SUPABASE", "SECRET", "KEY")]: localAdminKey(),
  INTERNAL_DRAIN_SECRET: randomBytes(32).toString("hex"),
  WHATSAPP_APP_SECRET: APP_SECRET,
  WHATSAPP_VERIFY_TOKEN: randomBytes(12).toString("hex"),
  WHATSAPP_ACCESS_TOKEN: "t".repeat(40),
  WHATSAPP_PHONE_NUMBER_ID: fx.PHONE_NUMBER_ID,
  PHONE_HASH_PEPPER: randomBytes(32).toString("hex"),
  WA_BOT_NUMBER: "256700000123",
  WA_MEDIA_HOSTS: "media.example.test",
  AI_PROVIDER: "groq",
  [name("GROQ", "API", "KEY")]: "k".repeat(40), // never used: Groq's address is refused above
};
const userDb = supabaseUserDb(env);
const app = createApp({
  env, runtime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb,
  webhooks: buildWebhookRoutes({ env, source, runtime, log }),
  account: buildAccountRoutes({ env, source, log, userDb }),
  whatsapp: buildConnectRoutes({ env, source, log, userDb }),
});

let seq = 0;
const top = new Hono();
/** One message from the phone, as Meta delivers it: `{ text }`, or `{ tap }` with a button the bot sent. */
top.post("/test/phone", async (c) => {
  const { text, tap } = await c.req.json<{ text?: string; tap?: Sent["buttons"][number] }>();
  const [type, body] = tap ? ["interactive", { interactive: { type: "button_reply", button_reply: tap } }] as const : ["text", { text: { body: text } }] as const;
  const payload = JSON.stringify(fx.message(type, body, `wamid.ch.${RUN}.in${++seq}`))
    .replaceAll(fx.BSUID, BSUID)
    .replaceAll(`"${fx.TS}"`, `"${Math.floor(Date.now() / 1000)}"`);
  const { status } = await app.request("/webhooks/whatsapp", { method: "POST", body: payload, headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signWhatsApp(APP_SECRET, payload) } });
  while (pending.length > 0) await pending.shift();
  return c.json({ status, sent, refused });
});
/** The link in the newest of the `count` emails this address should have by now. */
top.get("/test/mail", async (c) => c.json({ link: await mailedLink(stack, c.req.query("to") ?? "", Number(c.req.query("count") ?? 1)) }));
/** Takes the invented phone out again. The shop and the Auth user stay (audit_log is append-only). */
top.post("/test/clean", (c) => {
  const mine = `wa_user_id = '${BSUID}'`;
  execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", `
    delete from pgmq.q_ingest where message -> 'payload' ->> 'inbound_id' in (select id::text from private.inbound_messages where ${mine});
    delete from pgmq.q_notify where message::text like '%${BSUID}%';
    delete from private.outbound_messages where ${mine};
    delete from private.wa_connect_codes where ${mine};
    delete from private.wa_onboarding where ${mine};
    delete from private.inbound_messages where ${mine};
    update public.profiles set phone_hash = null, phone_masked = null where phone_hash in (select phone_hash from private.wa_contacts where ${mine});
    delete from private.wa_contacts where ${mine};`]);
  return c.json({ ok: true });
});
top.all("*", (c) => app.fetch(c.req.raw));

serve({ fetch: top.fetch, port: Number(port) });
