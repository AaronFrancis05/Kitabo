// The only place the Supabase secret key is read (invariant 2, SEC-24, V60).
import { z } from "zod";
import { EnvError } from "../env.ts";

const SystemEnv = z.object({
  SUPABASE_SECRET_KEY: z.string().regex(/^sb_secret_[A-Za-z0-9_-]+$/),
});
export type SystemEnv = z.infer<typeof SystemEnv>;

/** Validates the secret key. Throws EnvError naming the key, never its value (SEC-47). */
export function loadSystemEnv(source: Readonly<Record<string, string | undefined>>): SystemEnv {
  const result = SystemEnv.safeParse({ SUPABASE_SECRET_KEY: source.SUPABASE_SECRET_KEY });
  if (!result.success) throw new EnvError(["SUPABASE_SECRET_KEY"]);
  return result.data;
}
