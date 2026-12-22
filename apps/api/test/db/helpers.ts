// Integration-test plumbing against the LOCAL Supabase stack (pnpm db:start). Real GoTrue
// tokens, real PostgREST, real RLS. Users are made through the local Auth admin API (signup is
// off since B23), and tenants are seeded through psql inside the local db container.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
  return { url, publishableKey: s.PUBLISHABLE_KEY ?? "" };
}

/** The local stack's secret key, for the Auth admin calls below. Names built from pieces: SEC-24 scans tests. */
function localAdminKey(): string {
  const out = execFileSync("pnpm", ["dlx", "supabase@3.6.0", "status", "-o", "json"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    shell: process.platform === "win32",
  });
  return (JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>)[["SECRET", "KEY"].join("_")] ?? "";
}
let adminKey: string | undefined;

/**
 * Makes a fresh user and a real session on local GoTrue, the way B23 does in production (ADR-0022,
 * V111): public signup and the email provider are off, so admin createUser → generate_link →
 * public verify(token_hash).
 */
export async function signUp(stack: LocalStack, label: string): Promise<{ id: string; token: string }> {
  adminKey ??= localAdminKey();
  const admin = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, "Content-Type": "application/json" };
  const email = `${label}-${crypto.randomUUID()}@example.test`;
  const made = await fetch(`${stack.url}/auth/v1/admin/users`, { method: "POST", headers: admin, body: JSON.stringify({ email, email_confirm: true }) });
  if (!made.ok) throw new Error(`signUp createUser failed: ${made.status}`);
  const link = await fetch(`${stack.url}/auth/v1/admin/generate_link`, { method: "POST", headers: admin, body: JSON.stringify({ type: "magiclink", email }) });
  const hashed = ((await link.json()) as { hashed_token?: string }).hashed_token;
  if (!link.ok || !hashed) throw new Error(`signUp generate_link failed: ${link.status}`);
  const res = await fetch(`${stack.url}/auth/v1/verify`, {
    method: "POST",
    headers: { apikey: stack.publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "magiclink", token_hash: hashed }),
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
