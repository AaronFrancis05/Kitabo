import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { webEnv } from "./env.ts";
import { COOKIE, maxAgeOf, readSession, SESSION_COOKIE, sessionCookies } from "./session-cookie.ts";

const TIMEOUT_MS = 8_000;

/** Supabase Auth, for Server Functions and Route Handlers only: a page can't set cookies. */
export async function authClient() {
  const jar = await cookies();
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key } = webEnv();
  const client = createServerClient(url, key, {
    cookieOptions: { name: SESSION_COOKIE, ...COOKIE },
    cookies: {
      encode: "tokens-only", // the person's own details stay out of the cookie
      getAll: () => jar.getAll(),
      setAll: (list) => list.forEach((c) => jar.set(c.name, c.value, { ...COOKIE, maxAge: maxAgeOf(c) })),
    },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) }) },
  });
  return client.auth;
}

/**
 * Ends the session in the cookie, if there is one: here at once, and at Supabase so its refresh token
 * stops working (SEC-09). The cookie goes even when Supabase can't be reached.
 */
export async function endSession() {
  const jar = await cookies();
  const session = await readSession(jar.getAll());
  if (session) {
    const auth = await authClient();
    await auth.signOut({ scope: "local" }).catch(() => undefined);
  }
  for (const c of sessionCookies(jar.getAll(), null)) jar.set(c.name, "", { ...COOKIE, maxAge: 0 });
}
