import { z } from "zod";

const WebEnv = z.object({
  // The API our web server calls (ADR-0054). The browser only follows its links to the public legal pages.
  NEXT_PUBLIC_API_URL: z.url({ protocol: /^https?$/ }),
  // Supabase Auth. The browser sends a password here and nothing else (ADR-0054).
  NEXT_PUBLIC_SUPABASE_URL: z.url({ protocol: /^https?$/ }),
  // The public key only: any other kind of key stops the app from starting (invariant 2).
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().startsWith("sb_publishable_"),
  // Where "Get help" writes to. Optional: without it, the row isn't shown (F02 D4). Never a person's own address.
  NEXT_PUBLIC_SUPPORT_EMAIL: z.email().optional(),
});
export type WebEnv = z.infer<typeof WebEnv>;

/** Validates the env; the message names bad keys, never their values (SEC-47). */
export function loadWebEnv(source: Readonly<Record<string, string | undefined>>): WebEnv {
  const result = WebEnv.safeParse({
    NEXT_PUBLIC_API_URL: source.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_SUPABASE_URL: source.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: source.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_SUPPORT_EMAIL: source.NEXT_PUBLIC_SUPPORT_EMAIL || undefined, // set but empty means not set
  });
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((i) => String(i.path[0] ?? "?")))];
    throw new Error(`Invalid or missing environment variables: ${keys.join(", ")}`);
  }
  return result.data;
}
