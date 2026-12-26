import { Hono } from "hono";
import { MeResponse } from "@kitabo/contracts";
import type { AppEnv } from "../context.ts";
import type { UserDbFactory } from "../db.ts";
import type { ApiEnv } from "../env.ts";
import { rateLimitUser } from "../middleware/rate-limit.ts";
import { userDb } from "../middleware/user-db.ts";

/** `GET /v1/me`, after auth(). No role check: it only ever reads the caller's own rows (RLS and the filter). */
export function meRoutes(env: Pick<ApiEnv, "RATE_LIMIT_KEY_SECRET">, factory: UserDbFactory) {
  const r = new Hono<AppEnv>();
  r.get("/me", userDb(factory), rateLimitUser(env.RATE_LIMIT_KEY_SECRET, "read"), async (c) => {
    const me = await c.get("db").me();
    const body: MeResponse = MeResponse.parse({ shops: me.shops, whatsapp: { phone_masked: me.phoneMasked } });
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });
  return r;
}
