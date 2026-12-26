import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import type { AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";
import { LIMITS, rateKey, type Limit } from "../limits.ts";

/** Spends one from a budget through the caller's own database handle; throws 429 when it is empty. */
export async function hit(c: Context<AppEnv>, keyHash: string, l: Limit): Promise<void> {
  let result;
  try {
    result = await c.get("db").rateLimitHit(keyHash, l.limit, l.windowS);
  } catch (err) {
    // Fail closed: the request would hit the same database anyway, and failing open hides bugs.
    throw new ApiError("rate_limit_unavailable", { detail: "rate_limit_hit failed", cause: err });
  }
  if (!result.allowed) throw new ApiError("rate_limited", { retryAfterS: result.retryAfterS });
}

const USER_LIMITS = { read: LIMITS.userRead, write: LIMITS.userWrite, "wa-connect": LIMITS.connectStart } as const;

/** Per-user budget (SEC-04), one counter per kind. Runs after userDb(), before requireRole(). */
export function rateLimitUser(secret: string, kind: keyof typeof USER_LIMITS) {
  const limit = USER_LIMITS[kind];
  return createMiddleware<AppEnv>(async (c, next) => {
    await hit(c, await rateKey(secret, `user-${kind}`, c.get("user").id), limit);
    await next();
  });
}

/**
 * The caller's IP: Vercel overwrites x-forwarded-for and sets x-vercel-forwarded-for, so neither can
 * be spoofed there (V112). Off Vercel the reverse proxy must set x-forwarded-for. Without any, all
 * such callers share one budget: stricter, never looser.
 */
export function clientIp(c: Context): string {
  const raw = c.req.header("x-vercel-forwarded-for") ?? c.req.header("x-forwarded-for") ?? c.req.header("x-real-ip") ?? "";
  const first = raw.split(",")[0]?.trim() ?? "";
  return first === "" ? "unknown" : first.slice(0, 64);
}

/** private.rate_limit_hit, through whichever client the caller holds. */
export type RateLimitHit = (keyHash: string, limit: number, windowS: number) => Promise<{ allowed: boolean; retryAfterS: number }>;

/**
 * Per-IP budget for routes with no session yet (SEC-04, V112), kept from the ADR-0022 sign-in for
 * pre-auth routes; nothing mounts it today. `hitFn` is the system client's rate_limit_hit, because
 * there is no user client before sign-in. Fails closed, like the user limits.
 */
export function rateLimitIp(secret: string, scope: string, l: Limit, hitFn: RateLimitHit) {
  return createMiddleware<AppEnv>(async (c, next) => {
    let result;
    try {
      result = await hitFn(await rateKey(secret, `${scope}-ip`, clientIp(c)), l.limit, l.windowS);
    } catch (err) {
      throw new ApiError("rate_limit_unavailable", { detail: `${scope} rate_limit_hit failed`, cause: err });
    }
    if (!result.allowed) throw new ApiError("rate_limited", { retryAfterS: result.retryAfterS });
    await next();
  });
}

/**
 * Per-business budget. Runs after requireRole(), so only members spend it: a stranger
 * can't exhaust a business's budget by calling its id.
 */
export function rateLimitBusiness(secret: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    await hit(c, await rateKey(secret, "business", c.req.param("businessId") ?? ""), LIMITS.business);
    await next();
  });
}
