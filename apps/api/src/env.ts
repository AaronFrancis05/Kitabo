import { z } from "zod";

/** B19 D5: the consent version until L4 writes the real terms. */
export const DEFAULT_CONSENT_VERSION = "2026-12-draft-5";

const ApiEnv = z.object({
  KITABO_ENV: z.enum(["development", "test", "preview", "production"]),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  GIT_SHA: z.string().min(1).default("dev"),
  VERCEL_REGION: z.string().min(1).optional(),
  // Project URL, no trailing slash: the JWT issuer is `${SUPABASE_URL}/auth/v1` (ADR-0004).
  SUPABASE_URL: z.url({ protocol: /^https?$/ }).refine((u) => !u.endsWith("/"), "no trailing slash"),
  // The new publishable key (V60). Safe to ship to browsers, but the API reads it only from env.
  SUPABASE_PUBLISHABLE_KEY: z.string().regex(/^sb_publishable_[A-Za-z0-9_-]+$/),
  // The one browser origin allowed by CORS and the Origin guard (SEC-11).
  WEB_ORIGIN: z.url({ protocol: /^https?$/ }).refine((u) => new URL(u).origin === u, "an origin: scheme://host[:port]"),
  // HMAC key for rate-limit keys, so rate_limits stores no raw ids (ADR-0015).
  RATE_LIMIT_KEY_SECRET: z.string().min(32),
  // B19 D5: the terms/privacy version, shown on /legal/* and recorded on each consent row. L4 bumps it.
  CONSENT_VERSION: z.string().regex(/^[0-9a-z][0-9a-z.-]{0,31}$/).default(() => DEFAULT_CONSENT_VERSION),
});
export type ApiEnv = z.infer<typeof ApiEnv>;

export class EnvError extends Error {
  readonly keys: readonly string[];
  constructor(keys: readonly string[]) {
    // Names the bad keys only. Values never appear here or in logs (SEC-47).
    super(`Invalid or missing environment variables: ${keys.join(", ")}`);
    this.name = "EnvError";
    this.keys = keys;
  }
}

/** Validates the environment once, at boot. Throws EnvError; never echoes values. */
export function loadEnv(source: Readonly<Record<string, string | undefined>>): ApiEnv {
  const result = ApiEnv.safeParse({
    KITABO_ENV: source.KITABO_ENV,
    PORT: source.PORT,
    // Empty counts as missing: Vercel sets VERCEL_GIT_COMMIT_SHA to "" on a CLI deploy from a git worktree (B25).
    GIT_SHA: source.GIT_SHA || source.VERCEL_GIT_COMMIT_SHA || undefined,
    VERCEL_REGION: source.VERCEL_REGION,
    SUPABASE_URL: source.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: source.SUPABASE_PUBLISHABLE_KEY,
    WEB_ORIGIN: source.WEB_ORIGIN,
    RATE_LIMIT_KEY_SECRET: source.RATE_LIMIT_KEY_SECRET,
    CONSENT_VERSION: source.CONSENT_VERSION === "" ? undefined : source.CONSENT_VERSION,
  });
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((i) => String(i.path[0] ?? "?")))];
    throw new EnvError(keys);
  }
  // B19 D1: the dev-only send-by-phone fallback can never be set in production. Presence only:
  // the pairs hold phones, so they are parsed in system/env.ts, never here.
  if (result.data.KITABO_ENV === "production" && (source.WA_DEV_RECIPIENTS ?? "").trim() !== "") {
    throw new EnvError(["WA_DEV_RECIPIENTS"]);
  }
  return result.data;
}
