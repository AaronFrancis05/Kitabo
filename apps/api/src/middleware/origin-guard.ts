import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SAFE_SITES = new Set(["same-origin", "same-site", "none"]);

/**
 * CSRF defence in depth (SEC-11). Auth is a bearer token, not a cookie, so a forged request
 * carries no credentials; this still refuses browser writes from anywhere but the web app.
 * On writes: if `Origin` is present it must equal `webOrigin` (the web app is a different
 * origin, so its own requests are `Sec-Fetch-Site: cross-site`). With no `Origin`, a
 * `Sec-Fetch-Site` other than same-origin/same-site/none is refused. A request with neither
 * header is a non-browser client and is allowed.
 */
export function originGuard(webOrigin: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header("origin");
      const site = c.req.header("sec-fetch-site");
      if (origin !== undefined) {
        if (origin !== webOrigin) throw new ApiError("forbidden", { detail: "cross-origin write" });
      } else if (site !== undefined && !SAFE_SITES.has(site)) {
        throw new ApiError("forbidden", { detail: `write with sec-fetch-site ${site.slice(0, 20)}` });
      }
    }
    await next();
  });
}
