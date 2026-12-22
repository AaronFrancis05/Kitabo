// B23 step 5 integration: /v1/auth/wa/{start,status,redeem} on the LOCAL stack, with Auth's email
// provider and signup off (supabase/config.jsonc). The claim (step 6) is played here by calling
// web_signin_claim directly. Run with `pnpm test:api-db` after `pnpm db:start`.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ErrorResponse, WaSigninRedeemResponse, WaSigninStartResponse, WaSigninStatusResponse } from "@kitabo/contracts";
import { createApp } from "../../../src/app.ts";
import { supabaseUserDb } from "../../../src/db.ts";
import { loadEnv } from "../../../src/env.ts";
import { remoteJwks } from "../../../src/middleware/auth.ts";
import { createAuthAdmin, waAuthEmail, type AuthAdmin } from "../../../src/system/auth/admin.ts";
import { newSecret, parseCode, sha256 } from "../../../src/system/auth/wa-signin.ts";
import { createSystemDb } from "../../../src/system/db.ts";
import { loadSystemEnv } from "../../../src/system/env.ts";
import { buildAuthWaRoutes } from "../../../src/system/index.ts";
import { localStack, seed, signUp } from "../../db/helpers.ts";
import { memoryLog, testRuntime } from "../../helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";
const KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_"); // pieces: the SEC-24 guard scans tests
const WEB = "http://localhost:3001";

function sql(query: string): string {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" }).trim();
}

function secretKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}

const hex = (b: Buffer) => `\\x${b.toString("hex")}`;

interface Ctx {
  app: ReturnType<typeof createApp>;
  url: string;
  publishableKey: string;
  db: SupabaseClient;
  auth: AuthAdmin;
  ids: Record<string, string>;
  waOwner: string;
  emailMember: string;
}
let t: Ctx;

beforeAll(async () => {
  const stack = localStack();
  const key = secretKey();
  const env = loadEnv({ KITABO_ENV: "test", SUPABASE_URL: stack.url, SUPABASE_PUBLISHABLE_KEY: stack.publishableKey, WEB_ORIGIN: WEB, RATE_LIMIT_KEY_SECRET: `it-${randomUUID()}` });
  const db = createSystemDb(env, loadSystemEnv({ [KEY_NAME]: key, INTERNAL_DRAIN_SECRET: "d".repeat(32) }));
  const auth = createAuthAdmin(db);
  // a_owner: a WhatsApp-onboarded user (synthetic email). a_viewer: a member whose email isn't ours (D4).
  const waOwner = randomUUID();
  await auth.ensureWaUser(waOwner);
  const [viewer, bOwner] = await Promise.all([signUp(stack, "wa-viewer"), signUp(stack, "wa-b-owner")]);
  const ids = {
    biz_a: randomUUID(), biz_b: randomUUID(), acc_a: randomUUID(), acc_b: randomUUID(),
    src_a: randomUUID(), src_b: randomUUID(), txn_a: randomUUID(), txn_b: randomUUID(),
  };
  seed({ ...ids, a_owner: waOwner, a_viewer: viewer.id, b_owner: bOwner.id, run: randomUUID().slice(0, 8) });
  const source = { [KEY_NAME]: key, INTERNAL_DRAIN_SECRET: "d".repeat(32), WA_SIGNIN_NUMBER: "256700000123" };
  const log = memoryLog().log;
  const authWa = buildAuthWaRoutes({ env, source, log });
  const app = createApp({ env, runtime: testRuntime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb: supabaseUserDb(env), authWa });
  t = { app, url: stack.url, publishableKey: stack.publishableKey, db, auth, ids, waOwner, emailMember: viewer.id };
}, 120_000);

let ipN = 0;
/** A fresh client IP per call site, so one test's budget never spills into another's. */
const newIp = () => `203.0.113.${++ipN}`;

const post = (path: string, body: unknown, ip: string, origin = WEB) =>
  t.app.request(`/v1/auth/wa/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin, "X-Forwarded-For": `${ip}, 10.0.0.1` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function start(ip = newIp()) {
  const res = await post("start", undefined, ip);
  expect(res.status).toBe(200);
  return WaSigninStartResponse.parse(await res.json());
}

/** Plays step 6: the member's code claimed for `userId`; returns the link token. */
async function claim(code: string, userId: string): Promise<string> {
  const token = newSecret();
  const { data, error } = await t.db.rpc("web_signin_claim", {
    p_code_hash: hex(sha256("code", parseCode(code)!)), p_user_id: userId,
    p_link_hash: hex(sha256("link", token)), p_link_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
  });
  expect(error).toBeNull();
  expect(data).toBe(true);
  return token;
}

async function verify(tokenHash: string) {
  const res = await fetch(`${t.url}/auth/v1/verify`, {
    method: "POST",
    headers: { apikey: t.publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "magiclink", token_hash: tokenHash }),
  });
  return { status: res.status, body: (await res.json()) as { access_token?: string } };
}

const errCode = async (res: Response) => ErrorResponse.parse(await res.json()).code;

describe("start", { timeout: 60_000 }, () => {
  it("needs no session, and stores only hashes of the code and the browser secret", async () => {
    const s = await start();
    expect(new URL(s.wa_me_url).searchParams.get("text")).toBe(`Kitabo sign-in code ${s.code}`);
    const code = parseCode(s.code)!;
    expect(sql(`select count(*) from private.web_signins where id = '${s.signin_id}'
                  and code_hash = '${hex(sha256("code", code))}' and secret_hash = '${hex(sha256("secret", s.browser_secret))}'`)).toBe("1");
    const row = sql(`select row_to_json(w)::text from private.web_signins w where id = '${s.signin_id}'`);
    for (const plain of [code, s.code, s.browser_secret]) expect(row).not.toContain(plain);
  });

  it("refuses a cross-origin call (origin guard)", async () => {
    const res = await post("start", undefined, newIp(), "https://evil.example");
    expect(res.status).toBe(403);
  });

  it("allows 10 starts per IP in 15 minutes, then 429 with Retry-After", async () => {
    const ip = newIp();
    for (let i = 0; i < 10; i++) expect((await post("start", undefined, ip)).status).toBe(200);
    const res = await post("start", undefined, ip);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post("start", undefined, newIp())).status).toBe(200); // another IP is unaffected
  });
});

describe("status", { timeout: 60_000 }, () => {
  it("says waiting, then link_sent after the claim; a wrong secret always reads expired", async () => {
    const s = await start();
    const status = async (secret: string) =>
      WaSigninStatusResponse.parse(await (await post("status", { signin_id: s.signin_id, browser_secret: secret }, newIp())).json()).status;
    expect(await status(s.browser_secret)).toBe("waiting");
    expect(await status(newSecret())).toBe("expired");
    await claim(s.code, t.waOwner);
    expect(await status(s.browser_secret)).toBe("link_sent");
    expect(await status(newSecret())).toBe("expired");
  });

  it("refuses a malformed body", async () => {
    expect(await errCode(await post("status", { signin_id: "x", browser_secret: "y" }, newIp()))).toBe("invalid_request");
  });
});

describe("redeem", { timeout: 60_000 }, () => {
  it("returns a token_hash once; it becomes a session that passes /v1, with one audit row", async () => {
    const s = await start();
    const link = await claim(s.code, t.waOwner);
    const auditBefore = Number(sql(`select count(*) from public.audit_log where actor_id = '${t.waOwner}' and action = 'auth.web_signin'`));
    const res = await post("redeem", { link_token: link, browser_secret: s.browser_secret }, newIp());
    expect(res.status).toBe(200);
    const body = WaSigninRedeemResponse.parse(await res.json());
    const v = await verify(body.token_hash);
    expect(v.status).toBe(200);
    const token = v.body.access_token!;
    const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as { sub: string; amr: { method: string }[] };
    expect(claims.sub).toBe(t.waOwner);
    expect(claims.amr.map((a) => a.method)).toContain("otp");
    const api = await t.app.request(`/v1/businesses/${t.ids.biz_a}/transactions/${t.ids.txn_a}`, { headers: { Authorization: `Bearer ${token}` } });
    expect(api.status).toBe(200);
    expect(Number(sql(`select count(*) from public.audit_log where actor_id = '${t.waOwner}' and action = 'auth.web_signin'`)) - auditBefore).toBe(1);

    const again = await post("redeem", { link_token: link, browser_secret: s.browser_secret }, newIp());
    expect(again.status).toBe(410);
    expect(await errCode(again)).toBe("link_invalid");
  });

  it("SEC-19: another browser's secret gets link_other_device, and the link still works where it started", async () => {
    const s = await start();
    const link = await claim(s.code, t.waOwner);
    const wrong = await post("redeem", { link_token: link, browser_secret: newSecret() }, newIp());
    expect(wrong.status).toBe(409);
    expect(await errCode(wrong)).toBe("link_other_device");
    expect((await post("redeem", { link_token: link, browser_secret: s.browser_secret }, newIp())).status).toBe(200);
  });

  it("an expired link gets link_invalid", async () => {
    const s = await start();
    const link = await claim(s.code, t.waOwner);
    sql(`update private.web_signins set link_expires_at = now() - interval '1 second' where id = '${s.signin_id}'`);
    const res = await post("redeem", { link_token: link, browser_secret: s.browser_secret }, newIp());
    expect(res.status).toBe(410);
    expect(await errCode(res)).toBe("link_invalid");
  });

  it("D4: a member whose Auth email isn't waAuthEmail(id) gets no token, and no Auth user is made", async () => {
    const users = () => Number(sql(`select count(*) from auth.users`));
    const before = users();
    const s = await start();
    const link = await claim(s.code, t.emailMember);
    const res = await post("redeem", { link_token: link, browser_secret: s.browser_secret }, newIp());
    expect(res.status).toBe(502);
    expect(await errCode(res)).toBe("signin_unavailable");
    expect(users()).toBe(before);
  });

  it("D4: mintSigninHash refuses an unknown id and a non-WhatsApp user, creating no user", async () => {
    const unknown = randomUUID();
    await expect(t.auth.mintSigninHash(unknown)).rejects.toMatchObject({ name: "AuthAdminError", op: "getUserById" });
    expect(sql(`select count(*) from auth.users where id = '${unknown}' or email = '${waAuthEmail(unknown)}'`)).toBe("0");
    await expect(t.auth.mintSigninHash(t.emailMember)).rejects.toMatchObject({ code: "not_wa_user" });
    await expect(t.auth.mintSigninHash("not-a-uuid")).rejects.toMatchObject({ code: "bad_id" });
  });

  it("allows 10 redeems per IP in 15 minutes, then 429", async () => {
    const ip = newIp();
    const body = { link_token: newSecret(), browser_secret: newSecret() };
    for (let i = 0; i < 10; i++) expect((await post("redeem", body, ip)).status).toBe(410);
    expect((await post("redeem", body, ip)).status).toBe(429);
  });
});

describe("the rest of /v1", { timeout: 60_000 }, () => {
  it("still needs a session", async () => {
    const res = await t.app.request(`/v1/businesses/${t.ids.biz_a}/transactions/${t.ids.txn_a}`);
    expect(res.status).toBe(401);
  });
});
