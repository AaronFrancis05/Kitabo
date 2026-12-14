import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";
import type { UserDbFactory } from "../db.ts";

/** Builds a fresh database handle for the verified user. Must run after auth(). */
export function userDb(factory: UserDbFactory) {
  return createMiddleware<AppEnv>(async (c, next) => {
    c.set("db", factory(c.get("user")));
    await next();
  });
}
