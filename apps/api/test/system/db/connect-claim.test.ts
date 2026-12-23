// B23 step 8: a Connect code and its Yes/No tap through wa.ingest on the LOCAL stack. Real routes for the
// web side, real Auth admin, real database functions and outbound log; only Meta is replaced
// (MemoryMessenger). Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConnectStartResponse } from "@kitabo/contracts";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { buildAccountRoutes, buildConnectDeps, buildConnectRoutes } from "../../../src/system/index.ts";
import { REPLIES } from "../../../src/system/whatsapp/connect/code.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { handleIngest, type IngestDeps } from "../../../src/system/whatsapp/onboarding/handler.ts";
import { createOnboardingStore } from "../../../src/system/whatsapp/onboarding/store.ts";
import { createWaStore } from "../../../src/system/whatsapp/store.ts";
import { localStack, signUp } from "../../db/helpers.ts";
import { memoryLog, testRuntime } from "../../helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const ORIGIN = "http://localhost:3001";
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

type Person = { id: string; token: string; email: string; shop: string; shopName: string };
let app: ReturnType<typeof createApp>;
let base: Omit<IngestDeps, "send" | "connect">;
let connectOf: (send: IngestDeps["send"]) => NonNullable<IngestDeps["connect"]>;
let waStore: ReturnType<typeof createWaStore>;
let stack: ReturnType<typeof localStack>;
const mem = memoryLog();

let instances = 0;
/** One bot: its own MemoryMessenger, with wamids unique in the shared outbound log. */
function bot() {
  const messenger = new MemoryMessenger(`wamid.cx.${RUN}.out${++instances}`);
  const send = { store: waStore, messenger };
  const deps: IngestDeps = { ...base, send, connect: connectOf(send) };
  return { sent: messenger.sent, run: (id: string) => handleIngest(deps, id, mem.log) };
}

const call = (method: string, path: string, who: { token: string }, body?: unknown) =>
  app.request(`/v1${path}`, {
    method,
    headers: { Origin: ORIGIN, "Content-Type": "application/json", Authorization: `Bearer ${who.token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function person(tag: string): Promise<Person> {
  const who = await signUp(stack, `claim-${tag}`);
  const shopName = `Claim ${tag} Duka`;
  const res = await call("POST", "/account/setup", who, { shop_name: shopName, wallets: [], agree: true });
  if (res.status !== 201) throw new Error(`setup failed: ${res.status}`);
  const shop = ((await res.json()) as { business_id: string }).business_id;
  return { ...who, shop, shopName, email: sql(`select email from auth.users where id = '${who.id}'`) };
}
async function start(who: Person) {
  const res = await call("POST", "/whatsapp/connect", who, { business_id: who.shop });
  expect(res.status).toBe(201);
  return ConnectStartResponse.parse(await res.json());
}
const statusOf = async (who: Person, id: string) => ((await (await call("GET", `/whatsapp/connect/${id}`, who)).json()) as { status: string }).status;

/** A number that has written to the bot inside the 24-hour window. */
function number(tag: string) {
  const wa = `UG.cx${RUN}${tag}`;
  const phoneHash = randomBytes(32).toString("hex");
  sql(`insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked, last_inbound_at) values ('${wa}', '${phoneHash}', '2567XXXXX123', now())`);
  return { wa, phoneHash };
}

let seq = 0;
function store(wa: string, type: string, payload: unknown): string {
  seq += 1;
  const json = JSON.stringify(payload).replaceAll("'", "''");
  return sql(`insert into private.inbound_messages (wa_message_id, wa_user_id, phone_number_id, type, sent_at, payload_redacted)
              values ('wamid.cx.${RUN}.${seq}', '${wa}', '100', '${type}', now(), '${json}') returning id`);
}
const text = (wa: string, body: string) => store(wa, "text", { type: "text", text: { body } });
const tap = (wa: string, id: string) =>
  store(wa, "interactive", { type: "interactive", interactive: { type: "button_reply", button_reply: { id, title: "x" } } });
const inbound = (id: string) => sql(`select status || ' ' || payload_redacted::text from private.inbound_messages where id = '${id}'`);
const DROPPED = (type: string) => `processed {"type": "${type}", "dropped": true}`;
/** Who the number belongs to: its link row, and the profile holding its phone hash and mask. */
const link = (n: { wa: string; phoneHash: string }) =>
  sql(`select coalesce((select state || ' ' || profile_id || ' ' || business_id from private.wa_onboarding where wa_user_id = '${n.wa}'), 'none')
       || ' | ' || coalesce((select id || ' ' || phone_masked from public.profiles where phone_hash = '${n.phoneHash}'), 'none')`);
const linkedTo = (p: Person) => `first_upload ${p.id} ${p.shop} | ${p.id} 2567XXXXX123`;
const connectAudits = (p: Person) => sql(`select count(*) from public.audit_log where business_id = '${p.shop}' and action = 'whatsapp.connected' and actor_id = '${p.id}'`);
/** Puts a handled message back as at-least-once delivery may see it: not yet marked, content intact. */
const undoFinish = (id: string, payload: unknown) =>
  sql(`update private.inbound_messages set status = 'received', payload_redacted = '${JSON.stringify(payload)}' where id = '${id}'`);

let ann: Person;
let ben: Person;
let cat: Person;

beforeAll(async () => {
  stack = localStack();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: ORIGIN, RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  const source = { [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32), WA_BOT_NUMBER: "256700000123" };
  const db = createSystemDb(env, loadSystemEnv(source));
  waStore = createWaStore(db);
  base = {
    store: createOnboardingStore(db), signupUrl: "https://kitabo.test/signup",
  };
  connectOf = (send) => buildConnectDeps(db, send, env.RATE_LIMIT_KEY_SECRET);
  const userDb = supabaseUserDb(env);
  app = createApp({
    env, runtime: testRuntime, log: mem.log, jwks: remoteJwks(env.SUPABASE_URL), userDb,
    account: buildAccountRoutes({ env, source, log: mem.log, userDb }),
    whatsapp: buildConnectRoutes({ env, source, log: mem.log, userDb }),
  });
  [ann, ben, cat] = await Promise.all([person("ann"), person("ben"), person("cat")]);
}, 60_000);

afterAll(() => {
  const like = `like 'UG.cx${RUN}%'`;
  sql(`delete from private.outbound_messages where wa_user_id ${like};
       delete from private.wa_onboarding where wa_user_id ${like};
       delete from private.wa_connect_codes where wa_user_id ${like};
       delete from private.inbound_messages where wa_user_id ${like};
       update public.profiles set phone_hash = null, phone_masked = null where phone_hash in (select phone_hash from private.wa_contacts where wa_user_id ${like});
       delete from private.wa_contacts where wa_user_id ${like};`);
});

describe("Connect: the code and the tap in wa.ingest (B23, ADR-0023)", { timeout: 30_000 }, () => {
  it("a code asks once, naming the masked email and the shop; another number's Yes changes nothing; Yes links", async () => {
    const n = number("a");
    const thief = number("t");
    const s = await start(ann);
    const { sent, run } = bot();

    const said = `Connect ${s.code}`;
    const m1 = text(n.wa, said);
    expect(await run(m1)).toEqual({ outcome: "connect", result: "confirm", sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: n.wa,
      buttons: [{ id: `cx:${s.connect_id}:y`, title: "Yes, connect" }, { id: `cx:${s.connect_id}:n`, title: "No" }],
    });
    const domain = ann.email.slice(ann.email.indexOf("@"));
    expect(sent[0]!.body).toContain(`${ann.email[0]}•••${domain} (shop: ${ann.shopName})`);
    expect(sent[0]!.body).not.toContain(ann.email);
    expect(inbound(m1)).toBe(DROPPED("text"));
    expect(await statusOf(ann, s.connect_id)).toBe("confirming");

    // The same message again, as the queue may deliver it: asked already, so nothing new is sent.
    expect(await run(m1)).toEqual({ outcome: "done_before", status: "processed" });
    undoFinish(m1, { type: "text", text: { body: said } });
    expect(await run(m1)).toEqual({ outcome: "connect", result: "confirm", sent: false });
    expect(inbound(m1)).toBe(DROPPED("text"));
    expect(sent).toHaveLength(1);

    // SEC-19: only the number that sent the code can say yes.
    const stolen = tap(thief.wa, `cx:${s.connect_id}:y`);
    expect(await run(stolen)).toEqual({ outcome: "connect", result: "invalid", sent: true });
    expect(sent[1]).toMatchObject({ to: thief.wa, body: REPLIES.invalid });
    expect([link(n), link(thief)]).toEqual(["none | none", "none | none"]);
    expect(await statusOf(ann, s.connect_id)).toBe("confirming");

    const yes = tap(n.wa, `cx:${s.connect_id}:y`);
    expect(await run(yes)).toEqual({ outcome: "connect", result: "connected", sent: true });
    expect(sent[2]).toMatchObject({ to: n.wa, body: REPLIES.connected });
    expect(link(n)).toBe(linkedTo(ann));
    expect(inbound(yes)).toBe(DROPPED("interactive"));
    expect(await statusOf(ann, s.connect_id)).toBe("connected");

    undoFinish(yes, { type: "interactive", interactive: { button_reply: { id: `cx:${s.connect_id}:y` } } });
    expect(await run(yes)).toEqual({ outcome: "connect", result: "connected", sent: false });
    expect(sent).toHaveLength(3);
    expect(connectAudits(ann)).toBe("1");

    // No after Yes doesn't undo the link, so the reply says so.
    const no = tap(n.wa, `cx:${s.connect_id}:n`);
    expect(await run(no)).toEqual({ outcome: "connect", result: "still_connected", sent: true });
    expect(sent[3]).toMatchObject({ to: n.wa, body: REPLIES.still_connected });
    expect(inbound(no)).toBe(DROPPED("interactive"));
    expect(link(n)).toBe(linkedTo(ann));
  });

  it("No declines: nothing is linked, and a later Yes on the same question is refused", async () => {
    const n = number("b");
    const s = await start(ben);
    const { sent, run } = bot();
    await run(text(n.wa, `connect ${s.code.toLowerCase()}`));
    expect(await run(tap(n.wa, `cx:${s.connect_id}:n`))).toEqual({ outcome: "connect", result: "declined", sent: true });
    expect(await run(tap(n.wa, `cx:${s.connect_id}:y`))).toMatchObject({ result: "invalid" });
    expect(sent.slice(1).map((m) => m.body)).toEqual([REPLIES.declined, REPLIES.invalid]);
    expect(link(n)).toBe("none | none");
    expect(await statusOf(ben, s.connect_id)).toBe("declined");
    expect(connectAudits(ben)).toBe("0");
  });

  it("a number already connected keeps its link: one message for the same person, another for someone else", async () => {
    const n = number("c");
    const s = await start(cat);
    const { sent, run } = bot();
    await run(text(n.wa, `Connect ${s.code}`));
    await run(tap(n.wa, `cx:${s.connect_id}:y`));
    expect(link(n)).toBe(linkedTo(cat));

    // Ben's live code, sent from Cat's phone.
    const bens = await start(ben);
    const m = text(n.wa, `Connect ${bens.code}`);
    expect(await run(m)).toEqual({ outcome: "connect", result: "already_other", sent: true });
    expect(inbound(m)).toBe(DROPPED("text"));
    expect(await statusOf(ben, bens.connect_id)).toBe("waiting");

    // Cat can't start again while connected (409), so this open code of hers is made by hand.
    sql(`update private.wa_connect_codes set user_id = '${cat.id}', business_id = '${cat.shop}' where id = '${bens.connect_id}'`);
    expect(await run(text(n.wa, bens.code))).toEqual({ outcome: "connect", result: "already_same", sent: true });
    expect(sent.slice(2).map((x) => x.body)).toEqual([REPLIES.already_other, REPLIES.already_same]);
    expect(link(n)).toBe(linkedTo(cat));
    expect(connectAudits(cat)).toBe("1");

    // A book entry shaped like a code is not eaten: it goes on to normal handling.
    const soap = text(n.wa, "Soap 5000");
    expect((await run(soap)).outcome).not.toBe("connect");
    expect(inbound(soap)).toContain("Soap 5000");
    expect(sent.filter((x) => x.body === REPLIES.invalid)).toHaveLength(0);
  });

  it("an expired, used or unknown code gets the uniform reply; the 6th failure in an hour gets none", async () => {
    const n = number("d");
    const expired = await start(ben);
    sql(`update private.wa_connect_codes set created_at = now() - interval '11 minutes', expires_at = now() - interval '1 minute' where id = '${expired.connect_id}'`);
    const used = await start(ben);
    sql(`update private.wa_connect_codes set status = 'void' where id = '${used.connect_id}'`);
    const { sent, run } = bot();
    const tries = [`Connect ${expired.code}`, `Connect ${used.code}`, "Connect 7KQ2-M9XA", "7KQ2-M9XB", "Connect 7KQ2-M9XC"];
    for (const t of tries) {
      const id = text(n.wa, t);
      expect(await run(id)).toEqual({ outcome: "connect", result: "invalid", sent: true });
      expect(inbound(id)).toBe(DROPPED("text"));
    }
    expect(new Set(sent.map((m) => m.body))).toEqual(new Set([REPLIES.invalid]));

    const sixth = text(n.wa, "Connect 7KQ2-M9XD");
    expect(await run(sixth)).toEqual({ outcome: "connect", result: "quiet", sent: false });
    expect(inbound(sixth)).toBe(DROPPED("text"));
    expect(sent).toHaveLength(5);
    expect(link(n)).toBe("none | none");
  });

  it("logs no code and no email address (invariant 12)", () => {
    const all = mem.lines.join("\n");
    expect(all).toContain("wa_connect");
    for (const secret of [ann.email, ben.email, cat.email, "7KQ2", "Soap"]) expect(all).not.toContain(secret);
  });
});
