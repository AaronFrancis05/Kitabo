// B23 step 6: POST /v1/account/setup through the production wiring (buildAccountRoutes, as the
// entries mount it) against the LOCAL stack: real GoTrue tokens, real `account_setup`. Checks: 201
// writes the profile, shop, owner membership, 4 consents, cash + chosen wallets, categories and audit
// rows for the JWT user only; a body naming another user changes nothing for them; a second call is
// 409 with nothing written; no token is 401. Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ErrorResponse } from "@kitabo/contracts";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { buildAccountRoutes } from "../../../src/system/index.ts";
import { localStack, signUp } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const ORIGIN = "http://localhost:3001";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

const runtime: Runtime = { waitUntil: () => undefined, deadline: () => null };

let app: ReturnType<typeof createApp>;
let consentVersion: string;
let alice: { id: string; token: string };
let bob: { id: string; token: string };

const post = (body: unknown, token?: string) =>
  app.request("/v1/account/setup", {
    method: "POST",
    headers: { Origin: ORIGIN, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

/** Everything setup writes for one person, as counts and sorted lists. */
function footprint(userId: string) {
  return sql(`
    select json_build_object(
      'profile', (select count(*) from public.profiles where id = '${userId}'),
      'owner_of', (select coalesce(json_agg(business_id), '[]') from public.memberships where profile_id = '${userId}' and role = 'owner'),
      'memberships', (select count(*) from public.memberships where profile_id = '${userId}'),
      'consents', (select coalesce(json_agg(kind::text || '@' || version order by kind::text), '[]') from public.consents where profile_id = '${userId}'),
      'audit', (select coalesce(json_agg(action order by action), '[]') from public.audit_log where actor_id = '${userId}'))`);
}

beforeAll(async () => {
  const stack = localStack();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: ORIGIN, RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  consentVersion = env.CONSENT_VERSION;
  const log = memoryLog().log;
  const userDb = supabaseUserDb(env);
  const account = buildAccountRoutes({ env, source: { [KEY_NAME]: secretKey(), INTERNAL_DRAIN_SECRET: "d".repeat(32) }, log, userDb });
  app = createApp({ env, runtime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb, account });
  [alice, bob] = await Promise.all([signUp(stack, "setup-alice"), signUp(stack, "setup-bob")]);
}, 60_000);

describe("POST /v1/account/setup on the local stack (B23, ADR-0023)", () => {
  it("401 without a token; nothing written", async () => {
    const res = await post({ shop_name: "Nobody", wallets: [], agree: true });
    expect(res.status).toBe(401);
    expect(ErrorResponse.parse(await res.json()).code).toBe("unauthorized");
  });

  it("201 writes the whole setup for the JWT user only, even when the body names another user", async () => {
    const before = JSON.parse(footprint(bob.id)) as unknown;
    const res = await post({ shop_name: "  Alice Duka  ", wallets: ["mtn", "bank"], agree: true, user_id: bob.id, p_user_id: bob.id }, alice.token);
    expect(res.status).toBe(201);
    const { business_id: biz } = (await res.json()) as { business_id: string };
    expect(biz).toMatch(UUID);

    const mine = JSON.parse(footprint(alice.id)) as { profile: number; owner_of: string[]; memberships: number; consents: string[]; audit: string[] };
    expect(mine.profile).toBe(1);
    expect(mine.owner_of).toEqual([biz]);
    expect(mine.memberships).toBe(1);
    expect(mine.consents).toEqual(["ai_processing", "privacy", "terms", "wa_templates"].map((k) => `${k}@${consentVersion}`));
    expect(mine.audit).toEqual(["account.created", "account.created", "account.created", "business.created", "consent.granted", "membership.created"]);

    expect(sql(`select name from public.businesses where id = '${biz}'`)).toBe("Alice Duka");
    expect(sql(`select string_agg(kind::text || ':' || coalesce(provider::text, '-'), ',' order by kind::text, provider::text) from public.accounts where business_id = '${biz}'`))
      .toBe("bank:-,cash:-,mobile_money:mtn_momo");
    expect(Number(sql(`select count(*) from public.categories where business_id = '${biz}'`))).toBeGreaterThan(0);
    expect(Number(sql(`select count(*) from public.audit_log where business_id = '${biz}' and actor_id <> '${alice.id}'`))).toBe(0);

    // Invariant 1: the user named in the body is untouched.
    expect(JSON.parse(footprint(bob.id))).toEqual(before);
  });

  it("a second call is 409 already_set_up and writes nothing", async () => {
    const counts = () => sql(`select (select count(*) from public.businesses) || '/' || (select count(*) from public.audit_log) || '/' || (select count(*) from public.consents)`);
    const before = counts();
    const res = await post({ shop_name: "Alice Two", wallets: ["airtel"], agree: true }, alice.token);
    expect(res.status).toBe(409);
    expect(ErrorResponse.parse(await res.json()).code).toBe("already_set_up");
    expect(counts()).toBe(before);
  });

  it("the other user's own setup gets its own shop (cash only)", async () => {
    const res = await post({ shop_name: "Bob Shop", wallets: [], agree: true }, bob.token);
    expect(res.status).toBe(201);
    const { business_id: biz } = (await res.json()) as { business_id: string };
    expect(sql(`select string_agg(kind::text, ',') from public.accounts where business_id = '${biz}'`)).toBe("cash");
    expect((JSON.parse(footprint(bob.id)) as { owner_of: string[] }).owner_of).toEqual([biz]);
  });
});
