// The only place the Supabase secret key and the drain secret are read (invariant 2, SEC-24, SEC-36, V60).
import { z } from "zod";
import { EnvError } from "../env.ts";

const SystemEnv = z.object({
  SUPABASE_SECRET_KEY: z.string().regex(/^sb_secret_[A-Za-z0-9_-]+$/),
  // Shared with Vault's kitabo_drain_secret; signs pg_cron's drain requests (D12).
  INTERNAL_DRAIN_SECRET: z.string().min(32),
});
export type SystemEnv = z.infer<typeof SystemEnv>;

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
