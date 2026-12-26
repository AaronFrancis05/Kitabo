import { createMiddleware } from "hono/factory";
import type { AmrEntry, AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";

/** How recent a sign-in a sensitive action needs (B23, SEC-10): 15 minutes. */
export const FRESH_SESSION_S = 15 * 60;

/**
 * The `amr` methods that count as signing in (ADR-0023): email + password, Google (`oauth`), and
 * the mailed links. With PKCE, as the web uses them, Auth names those `email/signup` and `recovery`
 * (V252); without it, `otp` (V120); `magiclink` in case GoTrue names one so (V117). A second factor
 * (`totp`, `mfa/*`) is not a sign-in.
 */
export const SIGN_IN_METHODS = ["password", "oauth", "otp", "magiclink", "email/signup", "recovery"] as const;

/** Epoch seconds of the session's latest authentication by any of `methods`, or null if it has none. */
export function lastAuthAt(amr: readonly AmrEntry[], ...methods: string[]): number | null {
  let at: number | null = null;
  for (const e of amr) if (methods.includes(e.method) && (at === null || e.at > at)) at = e.at;
  return at;
}

/**
 * Refuses a sensitive action (connect WhatsApp; later B26 share links, B29 delete my data, F12 team
 * changes) unless the caller signed in, by any of SIGN_IN_METHODS, in the last `maxAgeS` seconds.
 * A refresh keeps the amr timestamps (V120), so a long-lived session can't pass for a fresh one.
 * The answer is 401 `reauth_required`: the web asks the person to sign in again.
 * Mount after `auth`, which sets the verified user.
 */
export function requireFreshSession(maxAgeS: number = FRESH_SESSION_S, now: () => number = () => Date.now()) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get("user") as AppEnv["Variables"]["user"] | undefined;
    if (user === undefined) throw new ApiError("unauthorized", { detail: "fresh-session check before auth" });
    const at = lastAuthAt(user.amr, ...SIGN_IN_METHODS);
    if (at === null) throw new ApiError("reauth_required", { detail: "no sign-in in amr" });
    const ageS = Math.floor(now() / 1000) - at;
    if (ageS > maxAgeS) throw new ApiError("reauth_required", { detail: `sign-in ${ageS}s old, limit ${maxAgeS}s` });
    await next();
  });
}
