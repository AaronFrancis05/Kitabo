// The one module outside system/** may import: src/entry/** only (D17, lint). It reads the
// system secrets itself, so no other file outside this folder ever sees them (invariant 2, SEC-24).
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import type { ApiEnv } from "../env.ts";
import { EnvError } from "../env.ts";
import { errorResponse } from "../errors.ts";
import type { Logger } from "../log.ts";
import type { Runtime } from "../runtime.ts";
import { createSystemDb } from "./db.ts";
import { createAiRunner } from "./ai.ts";
import { loadAiEnv, loadSystemEnv } from "./env.ts";
import { internalRoutes } from "./internal-routes.ts";
import { createDrainRunner } from "./jobs/kick.ts";
import { PgmqQueue, QueueError } from "./jobs/queue.ts";
import { defaultRegistry } from "./jobs/registry.ts";

export interface SystemDeps {
  env: Pick<ApiEnv, "SUPABASE_URL">;
  /** process.env, passed in by the entry. */
  source: Readonly<Record<string, string | undefined>>;
  runtime: Runtime;
  log: Logger;
}

/**
 * Builds /internal. If the system secrets are missing or bad, /internal fails closed with the
 * generic 500 and the log names the keys (SEC-47); the user-facing API keeps working.
 */
export function buildInternalRoutes({ env, source, runtime, log }: SystemDeps): Hono<AppEnv> {
  let system;
  let aiEnv;
  try {
    system = loadSystemEnv(source);
    aiEnv = loadAiEnv(source); // B08: no provider or key → /internal fails closed (ADR-0016)
  } catch (err) {
    log.error("system_env_invalid", { keys: err instanceof EnvError ? [...err.keys] : [] });
    const broken = new Hono<AppEnv>();
    broken.all("*", (c) => errorResponse(c, "misconfigured"));
    return broken;
  }
  const db = createSystemDb(env, system);
  const now = () => Date.now();
  const ai = createAiRunner({ env: aiEnv, db, log, now });
  const runDrain = createDrainRunner({ queue: new PgmqQueue(db), registry: defaultRegistry(), log, runtime, now, ai });
  const useNonce = async (nonce: string) => {
    const { data, error } = await db.rpc("drain_nonce_use", { p_nonce: nonce });
    if (error) throw new QueueError("drain_nonce_use", error.code ?? null);
    return data === true;
  };
  return internalRoutes({ secret: system.INTERNAL_DRAIN_SECRET, useNonce, runDrain, runtime, now });
}
