import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { TransactionParams, TransactionSummary } from "@kitabo/contracts";
import type { AppEnv } from "../context.ts";
import type { UserDbFactory } from "../db.ts";
import type { ApiEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { rateLimitBusiness, rateLimitUser } from "../middleware/rate-limit.ts";
import { requireRole } from "../middleware/require-role.ts";
import { userDb } from "../middleware/user-db.ts";


// Roles the transactions select policy allows (B04 migration: owner, staff, accountant).
const READ_ROLES = ["owner", "staff", "accountant"] as const;

const validParams = createMiddleware<AppEnv>(async (c, next) => {
  if (!TransactionParams.safeParse(c.req.param()).success) throw new ApiError("invalid_request", { detail: "params" });
  await next();
});

/** Mounted under /v1 after auth(). Each route: params, db, user limit, role, business limit, query. */
export function transactionRoutes(env: Pick<ApiEnv, "RATE_LIMIT_KEY_SECRET">, factory: UserDbFactory) {
  const r = new Hono<AppEnv>();

  r.get(
    "/businesses/:businessId/transactions/:id",
    validParams,
    userDb(factory),
    rateLimitUser(env.RATE_LIMIT_KEY_SECRET, "read"),
    requireRole(READ_ROLES),
    rateLimitBusiness(env.RATE_LIMIT_KEY_SECRET),
    async (c) => {
      const { businessId, id } = TransactionParams.parse(c.req.param());
      const row = await c.get("db").transaction(businessId, id);
      if (!row) throw new ApiError("not_found", { detail: "no such transaction" });
      // Parsed on the way out, so a schema drift is a 500 here, not a wrong number in a browser.
      const body: TransactionSummary = TransactionSummary.parse({
        id: row.id,
        business_id: row.business_id,
        kind: row.kind,
        direction: row.direction,
        amount: { minor: row.amount_minor_text, currency: row.currency },
        occurred_at: row.occurred_at,
        business_date: row.business_date,
        status: row.status,
        confidence_bp: row.confidence_bp,
      });
      c.header("Cache-Control", "private, no-store");
      return c.json(body);
    },
  );

  return r;
}
