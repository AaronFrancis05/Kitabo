// Vercel entry: the default export is the Hono app (V31). Reads process.env once.
import { getDeadline, waitUntil } from "@vercel/functions";
import { Hono } from "hono";
import { createApp } from "../app.ts";
import type { AppEnv } from "../context.ts";
import { EnvError, loadEnv } from "../env.ts";
import { supabaseUserDb } from "../db.ts";
import { createLogger } from "../log.ts";
import { remoteJwks } from "../middleware/auth.ts";
import type { Runtime } from "../runtime.ts";
import { buildAccountRoutes, buildConnectRoutes, buildInternalRoutes, buildReportRoutes, buildWebhookRoutes } from "../system/index.ts";

// waitUntil promises share the invocation's timeout; the drain stops 5 s before getDeadline() (V32).
const runtime: Runtime = {
  waitUntil: (promise) => void waitUntil(promise.catch(() => {})),
  deadline: () => getDeadline()?.getTime() ?? null,
};

function build(): Hono<AppEnv> {
  try {
    const log = createLogger({ sink: (line) => console.log(line) });
    const env = loadEnv(process.env);
    const internal = buildInternalRoutes({ env, source: process.env, runtime, log });
    const webhooks = buildWebhookRoutes({ env, source: process.env, runtime, log });
    const userDb = supabaseUserDb(env);
    const account = buildAccountRoutes({ env, source: process.env, log, userDb });
    const whatsapp = buildConnectRoutes({ env, source: process.env, log, userDb });
    const reports = buildReportRoutes({ env, source: process.env, log, userDb });
    return createApp({ env, runtime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb, internal, webhooks, account, whatsapp, reports });
  } catch (err) {
    // Fail closed with a generic body; the log names keys, never values (SEC-47).
    console.error(err instanceof EnvError ? err.message : "Environment validation failed");
    const broken = new Hono<AppEnv>();
    broken.all("*", (c) => {
      const id = crypto.randomUUID();
      c.header("X-Request-Id", id);
      return c.json({ code: "misconfigured", message: "Service unavailable", request_id: id }, 500);
    });
    return broken;
  }
}

export default build();
