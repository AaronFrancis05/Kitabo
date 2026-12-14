import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";

/**
 * Gives every request a server-generated ID, in `c.var.requestId` and the X-Request-Id header.
 * An incoming X-Request-Id is ignored, so a caller can't inject text into our logs (SEC-14).
 */
export function requestId(newId: () => string = () => crypto.randomUUID()) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const id = newId();
    c.set("requestId", id);
    c.header("X-Request-Id", id);
    await next();
  });
}
