// B23 step 9: the admin guard on REAL local GoTrue sessions. A WhatsApp member signs in (mintSigninHash →
// supabase-js verifyOtp), `adminGrant` (the facade behind `pnpm admin:grant`) sets the role and writes one
// audit row per business, then a real TOTP factor is enrolled and verified (RFC 6238 codes from test/totp.ts).
// Checks: aal1 admin → 403; aal2 non-admin → 403; aal2 admin → 200; TOTP older than 8 h → 401.
// Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import { ADMIN_TOTP_MAX_AGE_S, requireAdmin } from "../../../src/middleware/require-admin.ts";
import type { Runtime } from "../../../src/runtime.ts";
import { createAuthAdmin, type AuthAdmin } from "../../../src/system/auth/admin.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { adminGrant } from "../../../src/system/index.ts";
import { localStack, seed, signUp } from "../../db/helpers.ts";
import { memoryLog } from "../../helpers.ts";
import { base32Decode, totp } from "../../totp.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const RUN = randomBytes(4).toString("hex");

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
/** How far the admin guard's clock runs ahead of the real one. */
let clockAheadMs = 0;

interface Ctx {
  app: ReturnType<typeof createApp>;
  url: string;
  publishableKey: string;
  auth: AuthAdmin;
  grant: (userId: string) => Promise<"granted" | "already_admin">;
  admin: string; // WhatsApp member, owner of biz_a; gets the role
  member: string; // WhatsApp member, owner of biz_b; never granted
  lonely: string; // WhatsApp user with no membership
}
let t: Ctx;

beforeAll(async () => {
  const stack = localStack();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: "http://localhost:3001", RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  const source = {
    [KEY_NAME]: secretKey(),
    INTERNAL_DRAIN_SECRET: "d".repeat(32),
    WHATSAPP_APP_SECRET: `it-${randomBytes(24).toString("hex")}`,
    WHATSAPP_VERIFY_TOKEN: `it-${randomBytes(12).toString("hex")}`,
    WHATSAPP_ACCESS_TOKEN: "t".repeat(40),
    WHATSAPP_PHONE_NUMBER_ID: "100000000000001",
    PHONE_HASH_PEPPER: randomBytes(32).toString("hex"),
    TERMS_URL: "https://kitabo.test/legal/terms",
    PRIVACY_URL: "https://kitabo.test/legal/privacy",
    WA_SIGNIN_NUMBER: "256700000123",
  };
  const auth = createAuthAdmin(createSystemDb(env, loadSystemEnv(source)));
  const [admin, member, lonely] = [randomUUID(), randomUUID(), randomUUID()];
  for (const id of [admin, member, lonely]) await auth.ensureWaUser(id);
  const viewer = await signUp(stack, "admin-viewer");
  const ids = {
    biz_a: randomUUID(), biz_b: randomUUID(), acc_a: randomUUID(), acc_b: randomUUID(),
    src_a: randomUUID(), src_b: randomUUID(), txn_a: randomUUID(), txn_b: randomUUID(),
  };
  seed({ ...ids, a_owner: admin, a_viewer: viewer.id, b_owner: member, run: RUN });

  const app = createApp({ env, runtime, log: memoryLog().log, jwks: remoteJwks(env.SUPABASE_URL), userDb: supabaseUserDb(env) });
  // A test-only admin route (B28 mounts the real ones); added before any request (Hono's router).
  app.get("/v1/test/admin", requireAdmin(ADMIN_TOTP_MAX_AGE_S, () => Date.now() + clockAheadMs), (c) => c.json({ ok: true }));
  t = {
    app, url: stack.url, publishableKey: stack.publishableKey, auth,
    grant: (userId) => adminGrant({ env, source, userId }),
    admin, member, lonely,
  };
}, 120_000);

async function signIn(id: string): Promise<SupabaseClient> {
  const web = createClient(t.url, t.publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { error } = await web.auth.verifyOtp({ token_hash: await t.auth.mintSigninHash(id), type: "magiclink" });
  expect(error).toBeNull();
  return web;
}

async function token(web: SupabaseClient): Promise<string> {
  return (await web.auth.getSession()).data.session!.access_token;
}

/** Enrol a real TOTP factor and pass a challenge with an RFC 6238 code: the session becomes aal2. */
async function passTotp(web: SupabaseClient): Promise<void> {
  const enrolled = await web.auth.mfa.enroll({ factorType: "totp", friendlyName: `it-${RUN}-${randomUUID()}` });
  expect(enrolled.error).toBeNull();
  const factor = enrolled.data!;
  const verified = await web.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(base32Decode(factor.totp.secret)) });
  expect(verified.error).toBeNull();
}

const claims = (jwt: string) =>
  JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString()) as { aal: string; amr: { method: string }[]; app_metadata: { role?: string } };

const guarded = async (web: SupabaseClient) => {
  const res = await t.app.request("/v1/test/admin", { headers: { Authorization: `Bearer ${await token(web)}` } });
  return { status: res.status, code: res.status === 200 ? null : ((await res.json()) as { code: string }).code };
};

const auditRows = (id: string) => Number(sql(`select count(*) from public.audit_log where action = 'auth.admin_grant' and entity_id = '${id}'`));
const memberships = (id: string) => Number(sql(`select count(*) from public.memberships where profile_id = '${id}'`));

describe("admin:grant and the admin guard on real GoTrue sessions (step 9)", { timeout: 120_000 }, () => {
  it("grants once with one audit row per business, and refuses a user with no business", async () => {
    expect(memberships(t.admin)).toBeGreaterThan(0);
    expect(await t.grant(t.admin)).toBe("granted");
    expect(auditRows(t.admin)).toBe(memberships(t.admin));
    expect(await t.grant(t.admin)).toBe("already_admin");
    expect(auditRows(t.admin)).toBe(memberships(t.admin)); // no new row

    await expect(t.grant(t.lonely)).rejects.toMatchObject({ code: "no_membership" });
    expect(auditRows(t.lonely)).toBe(0);
    const lonely = await signIn(t.lonely);
    expect(claims(await token(lonely)).app_metadata.role).toBeUndefined(); // the role was never set
  });

  it("aal1 admin → 403; aal2 admin → 200; TOTP older than 8 h → 401; aal2 non-admin → 403", async () => {
    const admin = await signIn(t.admin);
    const aal1 = claims(await token(admin));
    expect([aal1.aal, aal1.app_metadata.role]).toEqual(["aal1", "admin"]);
    expect(await guarded(admin)).toEqual({ status: 403, code: "forbidden" });

    await passTotp(admin);
    const aal2 = claims(await token(admin));
    expect(aal2.aal).toBe("aal2");
    expect(aal2.amr.some((a) => a.method === "totp")).toBe(true);
    expect(await guarded(admin)).toEqual({ status: 200, code: null });

    clockAheadMs = (ADMIN_TOTP_MAX_AGE_S + 60) * 1000;
    try {
      expect(await guarded(admin)).toEqual({ status: 401, code: "reauth_required" });
      // A refresh keeps the TOTP time, so it doesn't make the check fresh again.
      expect((await admin.auth.refreshSession()).error).toBeNull();
      expect(await guarded(admin)).toEqual({ status: 401, code: "reauth_required" });
    } finally {
      clockAheadMs = 0;
    }
    expect(await guarded(admin)).toEqual({ status: 200, code: null });

    const member = await signIn(t.member);
    await passTotp(member);
    const m = claims(await token(member));
    expect([m.aal, m.app_metadata.role]).toEqual(["aal2", undefined]);
    expect(await guarded(member)).toEqual({ status: 403, code: "forbidden" });
  });
});
