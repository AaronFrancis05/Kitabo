// B19 D5: the public terms and privacy pages, which web setup asks people to agree to. Plain text, no sign-in,
// outside /v1. Plain text is not web UI, so Gate D2 holds. The global secure headers still apply.
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { privacyText } from "../legal/privacy.ts";
import { termsText } from "../legal/terms.ts";

export function legalRoutes(consentVersion: string): Hono<AppEnv> {
  const r = new Hono<AppEnv>();
  // Built once: the version is fixed for the process.
  const pages = { terms: termsText(consentVersion), privacy: privacyText(consentVersion) };
  for (const [path, body] of Object.entries(pages)) {
    r.get(`/${path}`, (c) => {
      c.header("Content-Type", "text/plain; charset=utf-8");
      c.header("Cache-Control", "public, max-age=300");
      return c.body(body);
    });
  }
  return r;
}
