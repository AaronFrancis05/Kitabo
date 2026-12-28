import { type NextRequest, NextResponse } from "next/server";
import { contentSecurityPolicy } from "./src/csp.ts";
import { webEnv } from "./src/server/env.ts";
import { keepSession } from "./src/server/refresh.ts";
import { COOKIE } from "./src/server/session-cookie.ts";

/**
 * Gives each page request its own nonce, which Next reads from the request's CSP header, and renews
 * the session before it runs out. It decides nothing about who may see a page: each page and action
 * checks that itself (F04).
 */
export async function proxy(request: NextRequest) {
  const changed = await keepSession(request.cookies.getAll());
  // The page behind this proxy must see the new session, not the one the browser sent.
  for (const { name, value } of changed) {
    if (value) request.cookies.set(name, value);
    else request.cookies.delete(name);
  }

  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const csp = contentSecurityPolicy({
    nonce,
    authOrigin: new URL(webEnv().NEXT_PUBLIC_SUPABASE_URL).origin,
    dev: process.env.NODE_ENV === "development",
  });
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);

  for (const { name, value, maxAge } of changed) response.cookies.set(name, value, { ...COOKIE, maxAge });
  // A cache that kept this answer would hand one person's session to the next (D7).
  if (changed.length > 0) response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  // Every page. Built files need no CSP of their own, and an icon must not renew the session beside its page.
  matcher: "/((?!_next/static|_next/image|favicon.ico$|icon.svg$|apple-icon.png$).*)",
};
