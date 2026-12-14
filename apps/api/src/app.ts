import { Hono } from "hono";
import type { HealthResponse } from "@kitabo/contracts";
import type { ApiEnv } from "./env.ts";
import type { Runtime } from "./runtime.ts";

export interface AppDeps {
  env: ApiEnv;
  runtime: Runtime;
}

/** Builds the API. Reads no env and no platform globals: the entries inject both. */
export function createApp({ env }: AppDeps): Hono {
  const app = new Hono();

  app.get("/health", (c) => {
    const body: HealthResponse = {
      status: "ok",
      env: env.KITABO_ENV,
      version: env.GIT_SHA,
      region: env.VERCEL_REGION ?? null,
    };
    c.header("Cache-Control", "no-store");
    return c.json(body);
  });

  app.notFound((c) => c.json({ code: "not_found", message: "Not found" }, 404));
  // No stack traces or internals in responses (SEC-16). request_id arrives with the logger in B06.
  app.onError((_err, c) => c.json({ code: "internal", message: "Internal error" }, 500));

  return app;
}
