import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import type { AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";
import { LIMITS, rateKey, type Limit } from "../limits.ts";

async function hit(c: Context<AppEnv>, keyHash: string, l: Limit): Promise<void> {
  let result;
  try {
    result = await c.get("db").rateLimitHit(keyHash, l.limit, l.windowS);
  } catch (err) {
    // Fail closed: the request would hit the same database anyway, and failing open hides bugs.
    throw new ApiError("rate_limit_unavailable", { detail: "rate_limit_hit failed", cause: err });
  }
  if (!result.allowed) throw new ApiError("rate_limited", { retryAfterS: result.retryAfterS });
}

/** Per-user budget (SEC-04). Runs after userDb(), before requireRole(). */
export function rateLimitUser(secret: string, kind: "read" | "write") {
  const limit = kind === "read" ? LIMITS.userRead : LIMITS.userWrite;
  return createMiddleware<AppEnv>(async (c, next) => {
    await hit(c, await rateKey(secret, `user-${kind}`, c.get("user").id), limit);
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
