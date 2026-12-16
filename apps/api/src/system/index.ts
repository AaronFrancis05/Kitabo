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
import { loadAiEnv, loadSystemEnv, loadWhatsAppEnv, type WhatsAppEnv } from "./env.ts";
import { internalRoutes } from "./internal-routes.ts";
import { createDrainRunner, kickDrain } from "./jobs/kick.ts";
import { PgmqQueue, QueueError } from "./jobs/queue.ts";
import { defaultRegistry, type AdminAlertDeps } from "./jobs/registry.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MetaCloudMessenger } from "./whatsapp/messenger.ts";
import { whatsappRoutes } from "./whatsapp/routes.ts";
import { sendText } from "./whatsapp/send.ts";
import { createWaStore } from "./whatsapp/store.ts";

/** The admin alert's sender: the real Messenger over the outbound log (D8, D9). */
function alertDeps(db: SupabaseClient, wa: WhatsAppEnv): AdminAlertDeps {
  const store = createWaStore(db);
  const messenger = new MetaCloudMessenger({
    accessToken: wa.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: wa.WHATSAPP_PHONE_NUMBER_ID,
    graphVersion: wa.WHATSAPP_GRAPH_VERSION,
  });
  return { adminWaUserId: wa.ADMIN_WA_USER_ID, send: (to, body, key) => sendText({ store, messenger }, to, body, key) };
}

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
  // WhatsApp settings are optional here: without them admin alerts park (D7, D9).
  let alert: AdminAlertDeps | undefined;
  try {
    alert = alertDeps(db, loadWhatsAppEnv(source));
  } catch (err) {
    log.warn("admin_alert_disabled", { keys: err instanceof EnvError ? [...err.keys] : [] });
  }
  const runDrain = createDrainRunner({ queue: new PgmqQueue(db), registry: defaultRegistry({ alert }), log, runtime, now, ai });
  const useNonce = async (nonce: string) => {
    const { data, error } = await db.rpc("drain_nonce_use", { p_nonce: nonce });
    if (error) throw new QueueError("drain_nonce_use", error.code ?? null);
    return data === true;
  };
  return internalRoutes({ secret: system.INTERNAL_DRAIN_SECRET, useNonce, runDrain, runtime, now });
}

/**
 * Builds /webhooks (B18). Missing or bad WhatsApp settings make it fail closed with the generic
 * 500 and a log naming the keys (SEC-47); Meta retries for 7 days (V80), so nothing is lost
 * while the keys are fixed.
 */
export function buildWebhookRoutes({ env, source, runtime, log }: SystemDeps): Hono<AppEnv> {
  let system;
  let wa;
  try {
    system = loadSystemEnv(source);
    wa = loadWhatsAppEnv(source);
  } catch (err) {
    log.error("webhook_env_invalid", { keys: err instanceof EnvError ? [...err.keys] : [] });
    const broken = new Hono<AppEnv>();
    broken.all("*", (c) => errorResponse(c, "misconfigured"));
    return broken;
  }
  const db = createSystemDb(env, system);
  const store = createWaStore(db);
  const now = () => Date.now();
  // Kicks notify only: ingest jobs park until B19 adds their handler (D7). No notify job needs
  // the AI runner, so this drain is built without one.
  const runDrain = createDrainRunner({ queue: new PgmqQueue(db), registry: defaultRegistry({ alert: alertDeps(db, wa) }), log, runtime, now });
  return whatsappRoutes({
    appSecret: wa.WHATSAPP_APP_SECRET,
    verifyToken: wa.WHATSAPP_VERIFY_TOKEN,
    pepper: wa.PHONE_HASH_PEPPER,
    store: (batch) => store.storeBatch(batch),
    kick: () => kickDrain(runtime, runDrain, ["notify"]),
    log,
    now,
  });
}
