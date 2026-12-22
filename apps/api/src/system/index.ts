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
import { buildBooksWiring } from "./books/wiring.ts";
import type { UploadDeps } from "./books/ingest.ts";
import { type AiEnv, loadAiEnv, loadMediaEnv, loadSigninEnv, loadSpeechEnv, loadSystemEnv, loadWhatsAppEnv, type MediaEnv, type SpeechEnv, type WhatsAppEnv } from "./env.ts";
import { internalRoutes } from "./internal-routes.ts";
import { createDrainRunner, webhookKick } from "./jobs/kick.ts";
import { PgmqQueue, QueueError } from "./jobs/queue.ts";
import { defaultRegistry, type AdminAlertDeps, type JobDefinition } from "./jobs/registry.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAuthAdmin } from "./auth/admin.ts";
import { createWebSigninStore, waSigninRoutes } from "./auth/wa-signin-routes.ts";
import { linkTokenFrom, type ClaimDeps } from "./auth/wa-signin-claim.ts";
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

/** rate_limit_hit through the system client (B23: pre-auth and per-account limits). */
function systemRateLimitHit(db: SupabaseClient) {
  return async (keyHash: string, limit: number, windowS: number) => {
    const { data, error } = await db.rpc("rate_limit_hit", { p_key_hash: keyHash, p_limit: limit, p_window_s: windowS });
    if (error) throw new Error(`rate_limit_hit: ${error.code ?? "-"}`);
    const row = (Array.isArray(data) ? data[0] : data) as { allowed?: unknown; retry_after_s?: unknown } | undefined;
    if (typeof row?.allowed !== "boolean" || typeof row.retry_after_s !== "number") throw new Error("rate_limit_hit: bad shape");
    return { allowed: row.allowed, retryAfterS: row.retry_after_s };
  };
}

/** What the sign-in claim needs beyond the database (B23); absent when the API env lacks it. */
export interface SigninWiring {
  webOrigin: string;
  rateKeySecret: string;
  /** The Supabase secret key: keys the link-token HMAC (see linkTokenFrom). */
  linkKey: string;
}

function claimDeps(db: SupabaseClient, wa: WhatsAppEnv, log: Logger, s: SigninWiring): ClaimDeps {
  const finish = async (id: string) => {
    const { data, error } = await db.rpc("wa_inbound_finish_signin", { p_id: id });
    if (error) throw new Error(`wa_inbound_finish_signin: ${error.code ?? "-"}`);
    return data === true;
  };
  return {
    onboarding: createOnboardingStore(db),
    signin: createWebSigninStore(db),
    finish,
    rateLimitHit: systemRateLimitHit(db),
    rateKeySecret: s.rateKeySecret,
    linkToken: linkTokenFrom(s.linkKey),
    webOrigin: s.webOrigin,
    send: sendDeps(db, wa, log),
    now: () => Date.now(),
  };
}

/** wa.ingest with its onboarding handler (B19), the sign-in claim (B23) and, when wired, the upload path (B20 D10). */
function ingestJob(db: SupabaseClient, wa: WhatsAppEnv, log: Logger, consentVersion: string, signin: SigninWiring | undefined, uploads?: UploadDeps): JobDefinition {
  return makeWaIngestJob({
    store: createOnboardingStore(db),
    auth: createAuthAdmin(db),
    send: sendDeps(db, wa, log),
    copy: { termsUrl: wa.TERMS_URL, privacyUrl: wa.PRIVACY_URL },
    consentVersion,
    uploads,
    signin: signin === undefined ? undefined : claimDeps(db, wa, log, signin),
  });
}

/** The WhatsApp-driven job handlers. Without them the jobs park (D7, D9); see defaultRegistry. */
interface WaJobs { alert: AdminAlertDeps; ingest: JobDefinition; extract?: JobDefinition; summary?: JobDefinition; review?: JobDefinition }

/**
 * Builds the WhatsApp jobs from settings that already loaded. Without the AI settings the books jobs
 * park and wa.ingest keeps the B19 behaviour; without WA_MEDIA_HOSTS media can't be downloaded, so
 * uploads park too (B19 `parked`, re-queued by B20) while extraction and the summary still run. Without
 * the Sunbird settings, or with only one of the two, voice notes are kept and wait (B22 D7).
 */
function waJobs(db: SupabaseClient, wa: WhatsAppEnv, aiEnv: AiEnv | undefined, source: SystemDeps["source"], log: Logger, consentVersion: string, signin?: SigninWiring): WaJobs {
  const alert = alertDeps(db, wa, log);
  if (aiEnv === undefined) return { alert, ingest: ingestJob(db, wa, log, consentVersion, signin) };
  let media: MediaEnv | undefined;
  try {
    media = loadMediaEnv(source);
  } catch (err) {
    log.warn("media_uploads_disabled", { keys: err instanceof EnvError ? [...err.keys] : [] });
  }
  let speech: SpeechEnv | undefined;
  try {
    speech = loadSpeechEnv(source);
  } catch (err) {
    log.warn("voice_notes_disabled", { keys: err instanceof EnvError ? [...err.keys] : [] });
  }
  const books = buildBooksWiring({ db, wa, ai: aiEnv, media, speech, send: sendDeps(db, wa, log), log, now: () => Date.now() });
  return { alert, ingest: ingestJob(db, wa, log, consentVersion, signin, books.uploads), extract: books.extract, summary: books.summary, review: books.review };
}

/** The entries pass the full ApiEnv; tests may leave the version out and get its default. */
const consentVersionOf = (env: SystemDeps["env"]) => env.CONSENT_VERSION ?? DEFAULT_CONSENT_VERSION;

/** B23: the claim runs only when the entry passed the web origin and the rate-limit key. */
const signinOf = (env: SystemDeps["env"], linkKey: string): SigninWiring | undefined =>
  env.WEB_ORIGIN !== undefined && env.RATE_LIMIT_KEY_SECRET !== undefined
    ? { webOrigin: env.WEB_ORIGIN, rateKeySecret: env.RATE_LIMIT_KEY_SECRET, linkKey }
    : undefined;

export interface SystemDeps {
  env: Pick<ApiEnv, "SUPABASE_URL"> & Partial<Pick<ApiEnv, "CONSENT_VERSION" | "WEB_ORIGIN" | "RATE_LIMIT_KEY_SECRET">>;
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
  // WhatsApp settings are optional here: without them admin alerts, wa.ingest and the books jobs park (D7, D9).
  let jobs: WaJobs | undefined;
  let wa: WhatsAppEnv | undefined;
  try {
    wa = loadWhatsAppEnv(source);
  } catch (err) {
    log.warn("whatsapp_jobs_disabled", { keys: err instanceof EnvError ? [...err.keys] : [] });
  }
  if (wa !== undefined) jobs = waJobs(db, wa, aiEnv, source, log, consentVersionOf(env), signinOf(env, system.SUPABASE_SECRET_KEY));
  const runDrain = createDrainRunner({ queue: new PgmqQueue(db), registry: defaultRegistry(jobs ?? {}), log, runtime, now, ai });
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
  // Kicks ingest (B19 onboarding and B20 uploads), notify and extract (ADR-0020), so the summary
  // goes out in under a minute. A password answer extracts inline in ingest, so the AI settings are
  // wired here too; without them the webhook still stores and onboards (B19 behaviour).
  let aiEnv: AiEnv | undefined;
  try {
    aiEnv = loadAiEnv(source);
  } catch (err) {
    log.warn("webhook_ai_disabled", { keys: err instanceof EnvError ? [...err.keys] : [] });
  }
  const jobs = waJobs(db, wa, aiEnv, source, log, consentVersionOf(env), signinOf(env, system.SUPABASE_SECRET_KEY));
  const ai = aiEnv ? createAiRunner({ env: aiEnv, db, log, now }) : undefined;
  const runDrain = createDrainRunner({ queue: new PgmqQueue(db), registry: defaultRegistry(jobs), log, runtime, now, ai });
  return whatsappRoutes({
    appSecret: wa.WHATSAPP_APP_SECRET,
    verifyToken: wa.WHATSAPP_VERIFY_TOKEN,
    pepper: wa.PHONE_HASH_PEPPER,
    store: (batch) => store.storeBatch(batch),
    kick: () => webhookKick(runtime, runDrain),
    log,
    now,
  });
}

/**
 * Builds /v1/auth/wa (B23, ADR-0022). Missing system secrets or WA_SIGNIN_NUMBER make it fail closed
 * with the generic 500 and a log naming the keys (SEC-47); the rest of the API keeps working.
 */
export function buildAuthWaRoutes({ env, source, log }: {
  env: Pick<ApiEnv, "SUPABASE_URL" | "RATE_LIMIT_KEY_SECRET">;
  source: SystemDeps["source"];
  log: Logger;
}): Hono<AppEnv> {
  let system;
  let signin;
  try {
    system = loadSystemEnv(source);
    signin = loadSigninEnv(source);
  } catch (err) {
    log.error("signin_env_invalid", { keys: err instanceof EnvError ? [...err.keys] : [] });
    const broken = new Hono<AppEnv>();
    broken.all("*", (c) => errorResponse(c, "misconfigured"));
    return broken;
  }
  const db = createSystemDb(env, system);
  const admin = createAuthAdmin(db);
  return waSigninRoutes({
    store: createWebSigninStore(db),
    rateLimitHit: systemRateLimitHit(db),
    mint: (userId) => admin.mintSigninHash(userId),
    rateKeySecret: env.RATE_LIMIT_KEY_SECRET,
    signinNumber: signin.WA_SIGNIN_NUMBER,
    log,
    now: () => Date.now(),
  });
}

/**
 * `admin:grant` (B23 D3): makes an existing member an admin, with its audit rows (see grantAdmin).
 * The entry passes process.env; the secret key is read here, never named outside system/** (SEC-24).
 */
export async function adminGrant({ env, source, userId }: {
  env: Pick<ApiEnv, "SUPABASE_URL">;
  source: SystemDeps["source"];
  userId: string;
}): Promise<"granted" | "already_admin"> {
  return createAuthAdmin(createSystemDb(env, loadSystemEnv(source))).grantAdmin(userId);
}
