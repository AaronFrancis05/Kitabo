import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { webEnv } from "./env.ts";
import { kindOf, logProblem } from "./log.ts";
import { COOKIE, maxAgeOf, readSession, type Session, SESSION_COOKIE, sessionCookies } from "./session-cookie.ts";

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

/** Ends one session at Supabase, so its refresh token stops working (SEC-09). It says nothing when it can't. */
async function revoke(session: Session) {
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: apikey } = webEnv();
  try {
    const { status, ok } = await fetch(`${url}/auth/v1/logout?scope=local`, {
      method: "POST",
      headers: { apikey, Authorization: `Bearer ${session.access_token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!ok) logProblem("sign out", { status });
  } catch (error) {
    logProblem("sign out", { code: kindOf(error) });
  }
}

/** The session that a new sign-in is about to replace. Call `end` once the new one is in. */
export async function replacedSession() {
  const old = await readSession((await cookies()).getAll());
  return { end: async () => (old ? revoke(old) : undefined) };
}

/** Signs this browser out. The cookie goes even when Supabase can't be reached. */
export async function endSession() {
  const jar = await cookies();
  const old = await replacedSession();
  for (const c of sessionCookies(jar.getAll(), null)) jar.set(c.name, "", { ...COOKIE, maxAge: 0 });
  await old.end();
}
