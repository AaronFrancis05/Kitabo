import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import type { AppEnv, AuthUser } from "../context.ts";
import type { Logger } from "../log.ts";

/**
 * Sets `c.var.log` (a child logger carrying request_id) and writes one line per request.
 * Allowlisted fields only. The route *pattern* is logged, never the raw path, so ids and
 * share tokens in URLs can't leak (SEC-14). Must run after requestId().
 */
export function accessLog(base: Logger, clock: () => number = () => performance.now()) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const start = clock();
    const log = base.child({ request_id: c.get("requestId") });
    c.set("log", log);
    await next();
    const user = c.get("user") as AuthUser | undefined;
    // Vercel's per-file type-check sees a global Response type without `status` (lib is
    // ES2024, no DOM; s18 deploy). Read it through a structural type so both compiles agree.
    const status = (c.res as unknown as { status: number }).status;
    log.info("http_request", {
      method: c.req.method,
      route: routePath(c, -1),
      status,
      ms: Math.round(clock() - start),
      user_id: user?.id ?? null,
    });
  });
}
