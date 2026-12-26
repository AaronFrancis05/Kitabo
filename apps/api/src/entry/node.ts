// Node entry: local dev and the Docker image (ADR-0002). Reads process.env once.
import { serve } from "@hono/node-server";
import { createApp } from "../app.ts";
import { EnvError, loadEnv, type ApiEnv } from "../env.ts";
import { supabaseUserDb } from "../db.ts";
import { createLogger } from "../log.ts";
import { remoteJwks } from "../middleware/auth.ts";
import type { Runtime } from "../runtime.ts";
import { buildAccountRoutes, buildConnectRoutes, buildInternalRoutes, buildReportRoutes, buildWebhookRoutes } from "../system/index.ts";

let env: ApiEnv;
try {
  env = loadEnv(process.env);
} catch (err) {
  // Fail closed: never run half-configured (SEC-47). The message names keys, not values.
  console.error(err instanceof EnvError ? err.message : "Environment validation failed");
  process.exit(1);
}

const log = createLogger({ sink: (line) => process.stdout.write(`${line}\n`) });

const pending = new Set<Promise<unknown>>();
const runtime: Runtime = {
  waitUntil(promise) {
    const tracked = promise.catch(() => {}).finally(() => pending.delete(tracked));
    pending.add(tracked);
  },
  deadline: () => null,
};

const internal = buildInternalRoutes({ env, source: process.env, runtime, log });
const webhooks = buildWebhookRoutes({ env, source: process.env, runtime, log });
const userDb = supabaseUserDb(env);
const account = buildAccountRoutes({ env, source: process.env, log, userDb });
const whatsapp = buildConnectRoutes({ env, source: process.env, log, userDb });
const reports = buildReportRoutes({ env, source: process.env, log, userDb });
const app = createApp({ env, runtime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb, internal, webhooks, account, whatsapp, reports });
const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`kitabo api listening on :${info.port} (${env.KITABO_ENV})`);
});

function shutdown(): void {
  server.close(() => {
    void Promise.allSettled(pending).then(() => process.exit(0));
  });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
