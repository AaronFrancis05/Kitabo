import { z } from "zod";

const WebEnv = z.object({
  // The only backend the browser talks to (CLAUDE.md "Who owns what"). No secrets live in apps/web.
  NEXT_PUBLIC_API_URL: z.url({ protocol: /^https?$/ }),
});
export type WebEnv = z.infer<typeof WebEnv>;

/** Validates the env; the message names bad keys, never their values (SEC-47). */
export function loadWebEnv(source: Readonly<Record<string, string | undefined>>): WebEnv {
  const result = WebEnv.safeParse({ NEXT_PUBLIC_API_URL: source.NEXT_PUBLIC_API_URL });
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((i) => String(i.path[0] ?? "?")))];
    throw new Error(`Invalid or missing environment variables: ${keys.join(", ")}`);
  }
  return result.data;
}
