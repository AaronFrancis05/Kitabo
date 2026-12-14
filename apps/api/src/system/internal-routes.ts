// /internal: called by pg_cron (through pg_net), never by browsers or users. It skips JWT auth
// and verifies its own signature instead (SEC-36). Mounted outside /v1.
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { AppEnv } from "../context.ts";
import { ApiError, errorResponse } from "../errors.ts";
import type { Runtime } from "../runtime.ts";
import { internalAuth } from "./internal-auth.ts";
import { kickDrain, type DrainRunner } from "./jobs/kick.ts";
import { QUEUES } from "./jobs/queue.ts";

export const INTERNAL_MAX_BODY_BYTES = 16 * 1024;

/** `{}` drains every queue; `{"queues": [...]}` only those. */
export const DrainBody = z.object({ queues: z.array(z.enum(QUEUES)).min(1).max(QUEUES.length).optional() }).strict();

export interface InternalRouteDeps {
  secret: string;
  useNonce: (nonce: string) => Promise<boolean>;
  runDrain: DrainRunner;
  runtime: Runtime;
  now: () => number;
}

export function internalRoutes(deps: InternalRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", bodyLimit({ maxSize: INTERNAL_MAX_BODY_BYTES, onError: (c) => errorResponse(c, "payload_too_large") }));

  app.post("/jobs/drain", internalAuth(deps), async (c) => {
    // Verified; only now is the body parsed (invariant 11).
    let json: unknown;
    try {
      json = JSON.parse(await c.req.text());
    } catch {
      throw new ApiError("invalid_request", { detail: "drain body is not JSON" });
    }
    const body = DrainBody.safeParse(json);
    if (!body.success) throw new ApiError("invalid_request", { detail: "drain body shape" });
    // The drain outlives the response: pg_net waits only seconds (drain_kick's timeout).
    kickDrain(deps.runtime, deps.runDrain, body.data.queues);
    return c.json({ status: "accepted" }, 202);
  });

  return app;
}
