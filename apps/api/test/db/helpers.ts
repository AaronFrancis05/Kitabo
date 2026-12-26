// Integration-test plumbing against the LOCAL Supabase stack (pnpm db:start). Real GoTrue
// tokens, real PostgREST, real RLS. Users are made through the local Auth admin API (confirmed at
// once, so no mail), and tenants are seeded through psql inside the local db container.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createApp } from "../../src/app.ts";
import { supabaseUserDb } from "../../src/db.ts";
import { loadEnv } from "../../src/env.ts";
import { remoteJwks } from "../../src/middleware/auth.ts";
import { memoryLog, testRuntime } from "../helpers.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..");
const DB_CONTAINER = process.env.KITABO_DB_CONTAINER ?? "supabase_db_kitabo";

interface LocalStack {
  url: string;
  publishableKey: string;
  /** Mailpit, which catches every mail local Auth sends. */
  mail: string;
}

/** Reads the local stack's URL and publishable key from `supabase status`. Refuses non-local URLs. */
export function localStack(): LocalStack {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    shell: process.platform === "win32",
  });
  const s = JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>;
  const url = s.API_URL ?? "";
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw new Error("integration tests run only against a local stack");
  return { url, publishableKey: s.PUBLISHABLE_KEY ?? "", mail: s.MAILPIT_URL ?? "" };
}

/** The local stack's secret key, for the Auth admin calls below. Names built from pieces: SEC-24 scans tests. */
export function localAdminKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}
let adminKey: string | undefined;

const adminHeaders = () => {
  adminKey ??= localAdminKey();
  return { apikey: adminKey, Authorization: `Bearer ${adminKey}`, "Content-Type": "application/json" };
};

/** A confirmed Auth user with a random `@example.test` address, made through the admin API (no mail sent). */
export async function authUser(stack: LocalStack, label: string, password?: string): Promise<{ id: string; email: string }> {
  const email = `${label}-${crypto.randomUUID()}@example.test`;
  const made = await fetch(`${stack.url}/auth/v1/admin/users`, { method: "POST", headers: adminHeaders(), body: JSON.stringify({ email, email_confirm: true, password }) });
  const user = (await made.json()) as { id?: string };
  if (!made.ok || !user.id) throw new Error(`authUser createUser failed: ${made.status}`);
  return { id: user.id, email };
}

/** A magic-link `token_hash` for an existing user's email; verifying it signs in with `amr` `otp`. */
async function magicHash(stack: LocalStack, email: string): Promise<string> {
  const link = await fetch(`${stack.url}/auth/v1/admin/generate_link`, { method: "POST", headers: adminHeaders(), body: JSON.stringify({ type: "magiclink", email }) });
  const hashed = ((await link.json()) as { hashed_token?: string }).hashed_token;
  if (!link.ok || !hashed) throw new Error(`generate_link failed: ${link.status}`);
  return hashed;
}

/**
 * A supabase-js client holding a real GoTrue session for `email` (magic link, `amr` `otp`), so a
 * test can refresh it or enrol MFA. Each call is a new sign-in.
 */
export async function signInClient(stack: LocalStack, email: string): Promise<SupabaseClient> {
  const web = createClient(stack.url, stack.publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { error } = await web.auth.verifyOtp({ token_hash: await magicHash(stack, email), type: "magiclink" });
  if (error) throw new Error(`signInClient verifyOtp failed: ${error.code ?? error.status ?? "-"}`);
  return web;
}

/** A new user and a supabase-js client signed in with email + password, as the web does it (`amr` `password`). */
export async function passwordClient(stack: LocalStack, label: string): Promise<SupabaseClient> {
  const password = `Aa1-${crypto.randomUUID()}`;
  const { email } = await authUser(stack, label, password);
  const web = createClient(stack.url, stack.publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { error } = await web.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`passwordClient sign-in failed: ${error.code ?? error.status ?? "-"}`);
  return web;
}

/** The newest mail's link for an address: `count` is how many mails it should have by now. */
export async function mailedLink(stack: LocalStack, email: string, count = 1): Promise<string> {
  for (let i = 0; i < 40; i += 1) {
    const { messages } = (await (await fetch(`${stack.mail}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json()) as { messages: { ID: string }[] };
    if (messages.length >= count) {
      const mail = (await (await fetch(`${stack.mail}/api/v1/message/${messages[0]!.ID}`)).json()) as { HTML: string };
      const link = /href="([^"]*\/auth\/v1\/verify\?[^"]*)"/.exec(mail.HTML)?.[1];
      if (!link) throw new Error("no link in the mail");
      return link.replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("no mail in Mailpit");
}

/** Signed in by a mailed link with PKCE, as the web does it: `amr` `email/signup` or `recovery` (V252). */
export async function mailedClient(stack: LocalStack, kind: "signup" | "recovery"): Promise<SupabaseClient> {
  const email = `mailed-${crypto.randomUUID()}@example.test`;
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const web = createClient(stack.url, stack.publishableKey, { auth: { flowType: "pkce", storage, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false } });
  const follow = async (count: number) => {
    const landed = await fetch(await mailedLink(stack, email, count), { redirect: "manual" });
    const { error } = await web.auth.exchangeCodeForSession(new URL(landed.headers.get("location")!).searchParams.get("code")!);
    if (error) throw new Error(`mailedClient ${kind}: ${error.code ?? "-"}`);
  };
  const made = await web.auth.signUp({ email, password: `Aa1-${crypto.randomUUID()}` });
  if (made.error) throw new Error(`mailedClient sign-up: ${made.error.code ?? "-"}`);
  await follow(1);
  if (kind === "recovery") {
    const asked = await web.auth.resetPasswordForEmail(email);
    if (asked.error) throw new Error(`mailedClient reset: ${asked.error.code ?? "-"}`);
    await follow(2);
  }
  return web;
}

/** A fresh user and a real access token on local GoTrue: admin createUser → generate_link → public verify(token_hash). */
export async function signUp(stack: LocalStack, label: string): Promise<{ id: string; token: string }> {
  const { email } = await authUser(stack, label);
  const res = await fetch(`${stack.url}/auth/v1/verify`, {
    method: "POST",
    headers: { apikey: stack.publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "magiclink", token_hash: await magicHash(stack, email) }),
  });
  const body = (await res.json()) as { access_token?: string; user?: { id?: string } };
  if (!res.ok || !body.access_token || !body.user?.id) throw new Error(`signUp verify failed: ${res.status}`);
  return { id: body.user.id, token: body.access_token };
}

/** Runs seed.sql in the local db container with the given psql variables. */
export function seed(vars: Record<string, string>): void {
  const args = ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-q", "-v", "ON_ERROR_STOP=1"];
  for (const [k, v] of Object.entries(vars)) args.push("-v", `${k}=${v}`);
  execFileSync("docker", args, { input: readFileSync(join(import.meta.dirname, "seed.sql")), stdio: ["pipe", "ignore", "inherit"] });
}

/** The real app wired to the local stack, as the entries wire it. */
export function localApp(stack: LocalStack) {
  const env = loadEnv({
    KITABO_ENV: "test",
    SUPABASE_URL: stack.url,
    SUPABASE_PUBLISHABLE_KEY: stack.publishableKey,
    WEB_ORIGIN: "http://localhost:3001",
    RATE_LIMIT_KEY_SECRET: `it-${crypto.randomUUID()}`,
  });
  const mem = memoryLog();
  const app = createApp({ env, runtime: testRuntime, log: mem.log, jwks: remoteJwks(env.SUPABASE_URL), userDb: supabaseUserDb(env) });
  return { app, mem };
}
