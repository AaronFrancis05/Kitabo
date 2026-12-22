import { createMiddleware } from "hono/factory";
import type { AmrEntry, AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";

/** How recent a sign-in a sensitive action needs (B23, ADR-0022): 15 minutes. */
export const FRESH_SESSION_S = 15 * 60;

/** Epoch seconds of the session's latest `method` authentication, or null if it has none. */
export function lastAuthAt(amr: readonly AmrEntry[], method: string): number | null {
  let at: number | null = null;
  for (const e of amr) if (e.method === method && (at === null || e.at > at)) at = e.at;
  return at;
}

/**
 * Refuses a sensitive action (B26 share links, B29 delete my data, F12 team changes) unless the
 * caller signed in with a WhatsApp link (`amr` method `otp`, ADR-0022) in the last `maxAgeS`
 * seconds. A refresh keeps the amr timestamps, so a long-lived session can't pass for a fresh one
 * (B23 D7). The answer is 401 `reauth_required`: the web runs the WhatsApp sign-in again.
 * Mount after `auth`, which sets the verified user.
 */
export function requireFreshSession(maxAgeS: number = FRESH_SESSION_S, now: () => number = () => Date.now()) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get("user") as AppEnv["Variables"]["user"] | undefined;
    if (user === undefined) throw new ApiError("unauthorized", { detail: "fresh-session check before auth" });
    const at = lastAuthAt(user.amr, "otp");
    if (at === null) throw new ApiError("reauth_required", { detail: "no otp sign-in in amr" });
    const ageS = Math.floor(now() / 1000) - at;
    if (ageS > maxAgeS) throw new ApiError("reauth_required", { detail: `otp sign-in ${ageS}s old, limit ${maxAgeS}s` });
    await next();
  });
}
