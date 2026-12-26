import "server-only";
import { z } from "zod";
import { webEnv } from "./env.ts";
import { kindOf, logProblem } from "./log.ts";
import { type Cookie, type CookieToSet, hasSessionCookie, readSession, type Session, sessionCookies } from "./session-cookie.ts";

const EARLY_S = 10 * 60;
/** Supabase's own words for "this session is over". Any other failure keeps it (F04 D6, V253). */
const GONE = new Set([
  "refresh_token_not_found",
  "refresh_token_already_used",
  "session_not_found",
  "session_expired",
  "user_not_found",
  "user_banned",
  "validation_failed", // a refresh token that isn't one
]);

const Refreshed = z.object({ access_token: z.string(), refresh_token: z.string(), expires_in: z.number(), expires_at: z.number().optional() });
const Refused = z.object({ code: z.string() });

/**
 * Renews a session that runs out within 10 minutes. auth-js isn't used here: when Supabase is busy it
 * deletes the session (V253), and when Supabase is down it retries for 30 s. The request is the same.
 */
async function refresh(session: Session, nowS: number): Promise<Session | "keep" | "gone"> {
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: apikey } = webEnv();
  try {
    const response = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey, "Content-Type": "application/json", "X-Supabase-Api-Version": "2024-01-01" },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
      cache: "no-store",
      // While the session still works, a slow Supabase mustn't hold the page up.
      signal: AbortSignal.timeout(session.expires_at > nowS ? 3_000 : 8_000),
    });
    const body: unknown = await response.json();
    if (response.ok) {
      const { access_token, refresh_token, expires_in, expires_at } = Refreshed.parse(body);
      return { access_token, refresh_token, expires_at: expires_at ?? nowS + expires_in };
    }
    const code = Refused.safeParse(body).data?.code;
    if (code && response.status < 500 && response.status !== 429 && GONE.has(code)) return "gone";
    logProblem("session refresh", { status: response.status, code });
  } catch (error) {
    logProblem("session refresh", { code: kindOf(error) });
  }
  return "keep";
}

/** The cookies this request should change. Usually none. */
export async function keepSession(jar: Cookie[], nowS = Math.floor(Date.now() / 1000)): Promise<CookieToSet[]> {
  if (!hasSessionCookie(jar)) return [];
  const session = await readSession(jar);
  if (!session) return sessionCookies(jar, null);
  if (session.expires_at - nowS >= EARLY_S) return [];
  const next = await refresh(session, nowS);
  if (next === "keep") return [];
  return sessionCookies(jar, next === "gone" ? null : next);
}
