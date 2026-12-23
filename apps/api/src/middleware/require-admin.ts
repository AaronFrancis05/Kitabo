import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";
import { lastAuthAt } from "./fresh-session.ts";

/** The `app_metadata.role` of a Kitabo admin. Only `admin:grant`, with the secret key, writes it (B23 D3). */
export const ADMIN_ROLE = "admin";

/** How recent the admin's TOTP check must be: 8 hours (B23, threat model SEC-41). */
export const ADMIN_TOTP_MAX_AGE_S = 8 * 60 * 60;

/**
 * Guards admin routes (B28). All three, from the verified token:
 * 1. `app_metadata.role = "admin"`, else 403 `forbidden`;
 * 2. `aal2` (the session passed a TOTP check), else 403 `forbidden`;
 * 3. a `totp` amr entry no older than `maxTotpAgeS`, else 401 `reauth_required`, and the web asks
 *    for a new TOTP code (a refresh keeps the amr time, so a long session can't pass for a fresh one).
 * The role is read from the token, so a revoked admin keeps it until the next refresh (≤ the JWT
 * expiry). Mount after `auth`.
 */
export function requireAdmin(maxTotpAgeS: number = ADMIN_TOTP_MAX_AGE_S, now: () => number = () => Date.now()) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get("user") as AppEnv["Variables"]["user"] | undefined;
    if (user === undefined) throw new ApiError("unauthorized", { detail: "admin check before auth" });
    if (user.appRole !== ADMIN_ROLE) throw new ApiError("forbidden", { detail: "not an admin" });
    if (user.aal !== "aal2") throw new ApiError("forbidden", { detail: `admin at ${user.aal ?? "no aal"}` });
    const at = lastAuthAt(user.amr, "totp");
    if (at === null) throw new ApiError("reauth_required", { detail: "aal2 without a totp amr" });
    const ageS = Math.floor(now() / 1000) - at;
    if (ageS > maxTotpAgeS) throw new ApiError("reauth_required", { detail: `totp ${ageS}s old, limit ${maxTotpAgeS}s` });
    await next();
  });
}
