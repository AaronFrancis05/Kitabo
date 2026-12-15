// The only place the Supabase secret key and the drain secret are read (invariant 2, SEC-24, SEC-36, V60).
import { z } from "zod";
import { EnvError } from "../env.ts";

const SystemEnv = z.object({
  SUPABASE_SECRET_KEY: z.string().regex(/^sb_secret_[A-Za-z0-9_-]+$/),
  // Shared with Vault's kitabo_drain_secret; signs pg_cron's drain requests (D12).
  INTERNAL_DRAIN_SECRET: z.string().min(32),
});
export type SystemEnv = z.infer<typeof SystemEnv>;

// B08 D3: the model provider, its key, and the daily caps in micro-USD (ADR-0013, ADR-0016).
// Only the chosen provider's key is required. Keys are read here only (invariant 2's rule).
const MICRO_USD = z.string().regex(/^[0-9]{1,15}$/).transform((s) => BigInt(s));
const API_KEY = z.string().min(20).max(500).regex(/^\S+$/);
const AiEnv = z
  .object({
    AI_PROVIDER: z.enum(["anthropic", "groq"]),
    ANTHROPIC_API_KEY: API_KEY.optional(),
    GROQ_API_KEY: API_KEY.optional(),
    AI_CAP_BUSINESS_DAILY_MICRO_USD: MICRO_USD.default(500_000n), // USD 0.50 (aip §9.3)
    AI_CAP_GLOBAL_DAILY_MICRO_USD: MICRO_USD.default(20_000_000n), // USD 20 (pilot)
  })
  .superRefine((env, ctx) => {
    const key = env.AI_PROVIDER === "anthropic" ? "ANTHROPIC_API_KEY" : "GROQ_API_KEY";
    if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: "required for the chosen AI_PROVIDER" });
  });
export type AiEnv = z.infer<typeof AiEnv>;

/** Validates the AI settings. Throws EnvError naming the bad keys, never their values (SEC-47). */
export function loadAiEnv(source: Readonly<Record<string, string | undefined>>): AiEnv {
  const empty = (v: string | undefined) => (v === "" ? undefined : v);
  const result = AiEnv.safeParse({
    AI_PROVIDER: empty(source.AI_PROVIDER),
    ANTHROPIC_API_KEY: empty(source.ANTHROPIC_API_KEY),
    GROQ_API_KEY: empty(source.GROQ_API_KEY),
    AI_CAP_BUSINESS_DAILY_MICRO_USD: empty(source.AI_CAP_BUSINESS_DAILY_MICRO_USD),
    AI_CAP_GLOBAL_DAILY_MICRO_USD: empty(source.AI_CAP_GLOBAL_DAILY_MICRO_USD),
  });
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new EnvError(keys);
  }
  return result.data;
}

/** Validates the system secrets. Throws EnvError naming the bad keys, never their values (SEC-47). */
export function loadSystemEnv(source: Readonly<Record<string, string | undefined>>): SystemEnv {
  const result = SystemEnv.safeParse({
    SUPABASE_SECRET_KEY: source.SUPABASE_SECRET_KEY,
    INTERNAL_DRAIN_SECRET: source.INTERNAL_DRAIN_SECRET,
  });
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
    throw new EnvError(keys);
  }
  return result.data;
}
