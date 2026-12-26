import "server-only";
import { combineChunks, createChunks, isChunkLike, stringFromBase64URL, stringToBase64URL } from "@supabase/ssr";
import { z } from "zod";

// The session cookie (SEC-09, F04 D7). `@supabase/ssr` writes it when someone signs in; the proxy
// reads and renews it here, in the same format.
export const SESSION_COOKIE = "kitabo-session";
const THIRTY_DAYS_S = 30 * 24 * 60 * 60;
/** As long as an email link works. */
const ONE_HOUR_S = 60 * 60;
const PREFIX = "base64-";

/** HttpOnly: no script can read it. */
export const COOKIE = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

/** Where to go after Google, kept for the few minutes that takes. */
export const NEXT_COOKIE = "kitabo-next";

const Session = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1), expires_at: z.number() });
export type Session = z.infer<typeof Session>;

export type Cookie = { name: string; value: string };
export type CookieToSet = Cookie & { maxAge: number };

/** How long a cookie of ours lives: the session, or the secret half of an email or Google link. */
export const maxAgeOf = ({ name, value }: Cookie): number => (value === "" ? 0 : name.endsWith("-code-verifier") ? ONE_HOUR_S : THIRTY_DAYS_S);

const isSession = ({ name }: Cookie) => isChunkLike(name, SESSION_COOKIE);
export const hasSessionCookie = (jar: Cookie[]) => jar.some(isSession);

/** Null when there is none, or when it can't be read. Nothing here proves the session is real: the API does. */
export async function readSession(jar: Cookie[]): Promise<Session | null> {
  const value = await combineChunks(SESSION_COOKIE, (name) => jar.find((c) => c.name === name)?.value);
  if (!value?.startsWith(PREFIX)) return null;
  try {
    return Session.parse(JSON.parse(stringFromBase64URL(value.slice(PREFIX.length))));
  } catch {
    return null;
  }
}

/** The cookies that replace what is in the jar. With null, they remove the session. */
export function sessionCookies(jar: Cookie[], session: Session | null): CookieToSet[] {
  const fresh = session ? createChunks(SESSION_COOKIE, PREFIX + stringToBase64URL(JSON.stringify(session))) : [];
  const stale = jar.filter((c) => isSession(c) && !fresh.some((f) => f.name === c.name)).map(({ name }) => ({ name, value: "" }));
  return [...stale, ...fresh].map((c) => ({ ...c, maxAge: maxAgeOf(c) }));
}
