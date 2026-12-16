// The one module outside system/** may import: src/entry/** only (D17, lint). It reads the
// system secrets itself, so no other file outside this folder ever sees them (invariant 2, SEC-24).
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { type ApiEnv, DEFAULT_CONSENT_VERSION, EnvError } from "../env.ts";
import { errorResponse } from "../errors.ts";
import type { Logger } from "../log.ts";
import type { Runtime } from "../runtime.ts";
import { createSystemDb } from "./db.ts";
import { createAiRunner } from "./ai.ts";
import { loadAiEnv, loadSystemEnv, loadWhatsAppEnv, type WhatsAppEnv } from "./env.ts";
import { internalRoutes } from "./internal-routes.ts";
import { createDrainRunner, kickDrain } from "./jobs/kick.ts";
import { PgmqQueue, QueueError } from "./jobs/queue.ts";
import { defaultRegistry, type AdminAlertDeps, type JobDefinition } from "./jobs/registry.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAuthAdmin } from "./auth/admin.ts";
import { MetaCloudMessenger } from "./whatsapp/messenger.ts";
import { makeWaIngestJob } from "./whatsapp/onboarding/handler.ts";
import { createOnboardingStore } from "./whatsapp/onboarding/store.ts";
import { whatsappRoutes } from "./whatsapp/routes.ts";
import { sendText } from "./whatsapp/send.ts";
import { createWaStore } from "./whatsapp/store.ts";

/** The real Messenger over the outbound log (D8), with the dev fallback when listed (B19 D1). */
function sendDeps(db: SupabaseClient, wa: WhatsAppEnv, log: Logger) {
  const messenger = new MetaCloudMessenger({
    accessToken: wa.WHATSAPP_ACCESS_TOKEN,
    phoneNumberId: wa.WHATSAPP_PHONE_NUMBER_ID,
    graphVersion: wa.WHATSAPP_GRAPH_VERSION,
    devRecipients: wa.WA_DEV_RECIPIENTS,
    log,
  });
  return { store: createWaStore(db), messenger };
}

/** The admin alert's sender (D9). */
function alertDeps(db: SupabaseClient, wa: WhatsAppEnv, log: Logger): AdminAlertDeps {
  const send = sendDeps(db, wa, log);
  return { adminWaUserId: wa.ADMIN_WA_USER_ID, send: (to, body, key) => sendText(send, to, body, key) };
}

/** wa.ingest with its onboarding handler (B19). */
function ingestJob(db: SupabaseClient, wa: WhatsAppEnv, log: Logger, consentVersion: string): JobDefinition {
  return makeWaIngestJob({
    store: createOnboardingStore(db),
    auth: createAuthAdmin(db),
    send: sendDeps(db, wa, log),
    copy: { termsUrl: wa.TERMS_URL, privacyUrl: wa.PRIVACY_URL },
    consentVersion,
  });
}

/** The entries pass the full ApiEnv; tests may leave the version out and get its default. */
const consentVersionOf = (env: SystemDeps["env"]) => env.CONSENT_VERSION ?? DEFAULT_CONSENT_VERSION;

export interface SystemDeps {
  env: Pick<ApiEnv, "SUPABASE_URL"> & Partial<Pick<ApiEnv, "CONSENT_VERSION">>;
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
  // WhatsApp settings are optional here: without them admin alerts and wa.ingest park (D7, D9).
  let alert: AdminAlertDeps | undefined;
  let ingest: JobDefinition | undefined;
  try {
    const wa = loadWhatsAppEnv(source);
    alert = alertDeps(db, wa, log);
    ingest = ingestJob(db, wa, log, consentVersionOf(env));
  } catch (err) {
    log.warn("whatsapp_jobs_disabled", { keys: err instanceof EnvError ? [...err.keys] : [] });
  }
  const runDrain = createDrainRunner({ queue: new PgmqQueue(db), registry: defaultRegistry({ alert, ingest }), log, runtime, now, ai });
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
  // Kicks ingest (B19 onboarding, so a reply goes out in seconds) and notify. Neither needs the
  // AI runner yet; B20 adds it when wa.ingest starts reading documents.
  const registry = defaultRegistry({ alert: alertDeps(db, wa, log), ingest: ingestJob(db, wa, log, consentVersionOf(env)) });
  const runDrain = createDrainRunner({ queue: new PgmqQueue(db), registry, log, runtime, now });
  return whatsappRoutes({
    appSecret: wa.WHATSAPP_APP_SECRET,
    verifyToken: wa.WHATSAPP_VERIFY_TOKEN,
    pepper: wa.PHONE_HASH_PEPPER,
    store: (batch) => store.storeBatch(batch),
    kick: () => kickDrain(runtime, runDrain, ["ingest", "notify"]),
    log,
    now,
  });
}
