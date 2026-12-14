// Vercel entry: the default export is the Hono app (V31). Reads process.env once.
import { Hono } from "hono";
import { createApp } from "../app.ts";
import type { AppEnv } from "../context.ts";
import { EnvError, loadEnv } from "../env.ts";
import { supabaseUserDb } from "../db.ts";
import { createLogger } from "../log.ts";
import { remoteJwks } from "../middleware/auth.ts";
import type { Runtime } from "../runtime.ts";

// B07 swaps this for @vercel/functions' waitUntil and getDeadline (V32).
// B01 has no background work, so nothing is handed to it yet.
const runtime: Runtime = {
  waitUntil: (promise) => void promise.catch(() => {}),
  deadline: () => null,
};

function build(): Hono<AppEnv> {
  try {
    const log = createLogger({ sink: (line) => console.log(line) });
    const env = loadEnv(process.env);
    return createApp({ env, runtime, log, jwks: remoteJwks(env.SUPABASE_URL), userDb: supabaseUserDb(env) });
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
