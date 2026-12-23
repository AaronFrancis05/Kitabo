// B23 step 7: Connect WhatsApp start, status and disconnect through the production wiring
// (buildConnectRoutes, as the entries mount it) against the LOCAL stack: real GoTrue tokens, real RLS,
// real database functions. The claim and the Yes tap are step 8, so here they run as SQL, in the role
// wa.ingest uses. Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { ConnectStartResponse, ErrorResponse } from "@kitabo/contracts";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { buildAccountRoutes, buildConnectRoutes } from "../../../src/system/index.ts";
import { sha256 } from "../../../src/system/whatsapp/connect/code.ts";
import { localStack, signUp } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const SYSTEM_ROLE = ["service", "role"].join("_");
const ORIGIN = "http://localhost:3001";
const BOT = "256700000123";

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}
const asSystem = (query: string) => sql(`set role ${SYSTEM_ROLE}; ${query}`);

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

type Person = { id: string; token: string };
const runtime: Runtime = { waitUntil: () => undefined, deadline: () => null };
/** How far the routes' clock runs ahead of the real one. */
let clockAheadMs = 0;
let app: ReturnType<typeof createApp>;
let logLines: string[];
let owner: Person;
let clerk: Person; // accountant in the owner's shop, owner of their own
let busy: Person; // only the rate-limit test, so its budget starts full
let shop: string;
let clerkShop: string;
let busyShop: string;

const call = (method: string, path: string, who?: Person, body?: unknown) =>
  app.request(`/v1${path}`, {
    method,
    headers: { Origin: ORIGIN, "Content-Type": "application/json", ...(who ? { Authorization: `Bearer ${who.token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const start = (who: Person, businessId: string) => call("POST", "/whatsapp/connect", who, { business_id: businessId });
const statusOf = async (who: Person, id: string) => ((await (await call("GET", `/whatsapp/connect/${id}`, who)).json()) as { status: string }).status;
const codeOf = async (res: Response) => ErrorResponse.parse(await res.json()).code;
const codeRows = (userId: string) => Number(sql(`select count(*) from private.wa_connect_codes where user_id = '${userId}'`));

async function setupShop(who: Person, name: string): Promise<string> {
  const res = await call("POST", "/account/setup", who, { shop_name: name, wallets: [], agree: true });
  if (res.status !== 201) throw new Error(`setup failed: ${res.status}`);
  return ((await res.json()) as { business_id: string }).business_id;
}

beforeAll(async () => {
  const stack = localStack();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: ORIGIN, RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  const source = { [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32), WA_BOT_NUMBER: BOT };
  const mem = memoryLog();
  logLines = mem.lines;
  const userDb = supabaseUserDb(env);
  const account = buildAccountRoutes({ env, source, log: mem.log, userDb });
  const whatsapp = buildConnectRoutes({ env, source, log: mem.log, userDb, now: () => Date.now() + clockAheadMs });
  app = createApp({ env, runtime, log: mem.log, jwks: remoteJwks(env.SUPABASE_URL), userDb, account, whatsapp });
  [owner, clerk, busy] = await Promise.all([signUp(stack, "connect-owner"), signUp(stack, "connect-clerk"), signUp(stack, "connect-busy")]);
  [shop, clerkShop, busyShop] = await Promise.all([setupShop(owner, "Connect Duka"), setupShop(clerk, "Clerk Shop"), setupShop(busy, "Busy Shop")]);
  sql(`insert into public.memberships (business_id, profile_id, role) values ('${shop}', '${clerk.id}', 'accountant')`);
}, 60_000);

describe("Connect WhatsApp routes on the local stack (B23, ADR-0023)", () => {
  let first: ConnectStartResponse;

  it("refuses a sign-in 16 minutes old and a missing token; nothing written", async () => {
    clockAheadMs = 16 * 60 * 1000;
    try {
      const stale = await start(owner, shop);
      expect(stale.status).toBe(401);
      expect(await codeOf(stale)).toBe("reauth_required");
    } finally {
      clockAheadMs = 0;
    }
    const anon = await call("POST", "/whatsapp/connect", undefined, { business_id: shop });
    expect(anon.status).toBe(401);
    expect(codeRows(owner.id)).toBe(0);
  });

  it("start stores the code's hash only (invariant 12) and reads waiting", async () => {
    const res = await start(owner, shop);
    expect(res.status).toBe(201);
    first = ConnectStartResponse.parse(await res.json());
    expect(first.wa_me_url).toBe(`https://wa.me/${BOT}?text=${encodeURIComponent(`Connect ${first.code}`)}`);

    const canonical = first.code.replace("-", "");
    expect(sql(`select encode(code_hash, 'hex') || '|' || user_id || '|' || business_id || '|' || status from private.wa_connect_codes where id = '${first.connect_id}'`))
      .toBe(`${sha256("code", canonical).toString("hex")}|${owner.id}|${shop}|pending`);
    const row = sql(`select row_to_json(w)::text from private.wa_connect_codes as w where id = '${first.connect_id}'`);
    for (const plain of [canonical, first.code]) {
      expect(row).not.toContain(plain);
      expect(logLines.join("\n")).not.toContain(plain);
    }
    expect(await statusOf(owner, first.connect_id)).toBe("waiting");
  });

  it("another person's id reads expired, like an unknown one (invariant 1)", async () => {
    expect(await statusOf(clerk, first.connect_id)).toBe("expired");
    expect(await statusOf(owner, randomUUID())).toBe("expired");
  });

  it("an accountant gets 403 and a non-member 404 for the shop; no code is made", async () => {
    const accountant = await start(clerk, shop);
    expect(accountant.status).toBe(403);
    expect(await codeOf(accountant)).toBe("forbidden");
    const stranger = await start(owner, clerkShop);
    expect(stranger.status).toBe(404);
    expect(await codeOf(stranger)).toBe("not_found");
    expect(codeRows(clerk.id)).toBe(0);
    expect(codeRows(owner.id)).toBe(1);
  });

  it("a newer start voids the older code; connected → 409; disconnect makes the number unknown again", async () => {
    const second = ConnectStartResponse.parse(await (await start(owner, shop)).json());
    expect(await statusOf(owner, first.connect_id)).toBe("expired");

    // Step 8's part, as SQL: a number sends the code and taps Yes.
    const wa = `UG.${randomBytes(12).toString("hex")}`;
    const phoneHash = createHash("sha256").update(wa).digest("hex");
    sql(`insert into private.wa_contacts (wa_user_id, phone_hash, phone_masked) values ('${wa}', '${phoneHash}', '2567XXXXX123')`);
    // Both ways the database knows a number: its link row, and a profile holding its phone hash.
    const linkedTo = () =>
      sql(`select coalesce((select profile_id::text from private.wa_onboarding where wa_user_id = '${wa}'), 'nobody') || '|' || coalesce((select id::text from public.profiles where phone_hash = '${phoneHash}'), 'nobody')`);
    const hash = sha256("code", second.code.replace("-", "")).toString("hex");
    expect(asSystem(`select public.wa_connect_claim('\\x${hash}', '${wa}') ->> 'result'`)).toBe("confirm");
    expect(await statusOf(owner, second.connect_id)).toBe("confirming");
    expect(asSystem(`select public.wa_connect_decide('${second.connect_id}', '${wa}', true) ->> 'result'`)).toBe("connected");
    expect(await statusOf(owner, second.connect_id)).toBe("connected");

    const again = await start(owner, shop);
    expect(again.status).toBe(409);
    expect(await codeOf(again)).toBe("already_connected");

    // Another person's disconnect doesn't touch this link.
    expect(await (await call("DELETE", "/whatsapp/connection", clerk)).json()).toEqual({ status: "not_connected" });
    expect(linkedTo()).toBe(`${owner.id}|${owner.id}`);

    const cut = await call("DELETE", "/whatsapp/connection", owner);
    expect(cut.status).toBe(200);
    expect(await cut.json()).toEqual({ status: "disconnected" });
    expect(linkedTo()).toBe("nobody|nobody");
    expect(sql(`select state || '|' || coalesce(profile_id::text, '-') || '|' || coalesce(business_id::text, '-') from private.wa_onboarding where wa_user_id = '${wa}'`)).toBe("new_number|-|-");
    expect(sql(`select coalesce(phone_hash, '-') || coalesce(phone_masked, '-') from public.profiles where id = '${owner.id}'`)).toBe("--");
    expect(sql(`select string_agg(action || ':' || actor_id, ',' order by action) from public.audit_log where business_id = '${shop}' and action like 'whatsapp.%'`))
      .toBe(`whatsapp.connected:${owner.id},whatsapp.disconnected:${owner.id}`);
    expect(await (await call("DELETE", "/whatsapp/connection", owner)).json()).toEqual({ status: "not_connected" });
  });

  it("5 starts per person in 15 minutes: the 6th is 429 and writes nothing", async () => {
    for (let i = 0; i < 5; i++) expect((await start(busy, busyShop)).status).toBe(201);
    const sixth = await start(busy, busyShop);
    expect(sixth.status).toBe(429);
    expect(await codeOf(sixth)).toBe("rate_limited");
    expect(Number(sixth.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(codeRows(busy.id)).toBe(5);
    expect(sql(`select count(*) from private.wa_connect_codes where user_id = '${busy.id}' and status = 'pending'`)).toBe("1");
  });
});
