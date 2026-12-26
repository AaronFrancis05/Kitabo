import { type NextRequest, NextResponse } from "next/server";
import { contentSecurityPolicy } from "./src/csp.ts";
import { loadWebEnv } from "./src/env.ts";

// NEXT_PUBLIC_* is written into the bundle only where it is named in full.
const { NEXT_PUBLIC_API_URL } = loadWebEnv({
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_SUPPORT_EMAIL: process.env.NEXT_PUBLIC_SUPPORT_EMAIL,
});

/** Gives each page request its own nonce. Next reads it from the request's CSP header. */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const csp = contentSecurityPolicy({
    nonce,
    apiOrigin: new URL(NEXT_PUBLIC_API_URL).origin,
    dev: process.env.NODE_ENV === "development",
  });
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Every page. Built files need no CSP of their own.
  matcher: "/((?!_next/static|_next/image|favicon.ico).*)",
};
