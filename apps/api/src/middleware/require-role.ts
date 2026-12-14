import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";
import type { MemberRole } from "../db.ts";
import { ApiError } from "../errors.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Checks the caller's role in `:businessId` (SEC-17). A non-member gets 404, so the API doesn't
 * reveal that a business exists (ADR-0004); a member without the role gets 403. RLS still
 * guards every query behind this: it is the first wall, not the only one (invariant 1).
 */
export function requireRole(roles: readonly MemberRole[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const businessId = c.req.param("businessId");
    if (!businessId || !UUID.test(businessId)) throw new ApiError("not_found", { detail: "bad businessId" });
    const role = await c.get("db").myRole(businessId);
    if (role === null) throw new ApiError("not_found", { detail: "not a member" });
    if (!roles.includes(role)) throw new ApiError("forbidden", { detail: `role ${role} not in ${roles.join(",")}` });
    await next();
  });
}
