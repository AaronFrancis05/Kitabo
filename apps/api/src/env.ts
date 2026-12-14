import { z } from "zod";

const ApiEnv = z.object({
  KITABO_ENV: z.enum(["development", "test", "preview", "production"]),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  GIT_SHA: z.string().min(1).default("dev"),
  VERCEL_REGION: z.string().min(1).optional(),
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
    GIT_SHA: source.GIT_SHA ?? source.VERCEL_GIT_COMMIT_SHA,
    VERCEL_REGION: source.VERCEL_REGION,
  });
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((i) => String(i.path[0] ?? "?")))];
    throw new EnvError(keys);
  }
  return result.data;
}
