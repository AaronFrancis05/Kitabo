// Vercel entry: the default export is the Hono app (V31). Reads process.env once.
import { Hono } from "hono";
import { createApp } from "../app.ts";
import { EnvError, loadEnv } from "../env.ts";
import type { Runtime } from "../runtime.ts";

// B07 swaps this for @vercel/functions' waitUntil and getDeadline (V32).
// B01 has no background work, so nothing is handed to it yet.
const runtime: Runtime = {
  waitUntil: (promise) => void promise.catch(() => {}),
  deadline: () => null,
};

function build(): Hono {
  try {
    return createApp({ env: loadEnv(process.env), runtime });
  } catch (err) {
    // Fail closed with a generic body; the log names keys, never values (SEC-47).
    console.error(err instanceof EnvError ? err.message : "Environment validation failed");
    const broken = new Hono();
    broken.all("*", (c) => c.json({ code: "misconfigured", message: "Service unavailable" }, 500));
    return broken;
  }
}

export default build();
