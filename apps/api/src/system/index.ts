// The one module outside system/** may import: src/entry/** only (D17, lint). It reads the
// system secrets itself, so no other file outside this folder ever sees them (invariant 2, SEC-24).
import { Hono } from "hono";
import type { AppEnv } from "../context.ts";
import { type ApiEnv, EnvError } from "../env.ts";
import { errorResponse } from "../errors.ts";
import type { Logger } from "../log.ts";
import type { Runtime } from "../runtime.ts";
import type { UserDbFactory } from "../db.ts";
import type { RateLimitHit } from "../middleware/rate-limit.ts";
import { accountRoutes, createAccountSetupStore } from "./account/setup-routes.ts";
import { createSystemDb } from "./db.ts";
import { createAiRunner } from "./ai.ts";
import { buildBooksWiring } from "./books/wiring.ts";
import { createBooksStore } from "./books/store.ts";
import type { UploadDeps } from "./books/ingest.ts";
import { type AiEnv, loadAiEnv, loadBotEnv, loadMediaEnv, loadReportCommentEnv, loadSpeechEnv, loadSystemEnv, loadTemplateAdminEnv, loadWhatsAppEnv, type MediaEnv, type SpeechEnv, type WhatsAppEnv } from "./env.ts";
import { internalRoutes } from "./internal-routes.ts";
import { createDrainRunner, webhookKick } from "./jobs/kick.ts";
import { PgmqQueue, QueueError } from "./jobs/queue.ts";
import { defaultRegistry, type AdminAlertDeps, type JobDefinition } from "./jobs/registry.ts";
import { ugWhatsAppTemplates } from "@kitabo/country-packs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAuthAdmin } from "./auth/admin.ts";
import { type ConnectDeps, createClaimStore } from "./whatsapp/connect/claim.ts";
import { connectRoutes, createConnectStore } from "./whatsapp/connect/routes.ts";
import { MetaCloudMessenger } from "./whatsapp/messenger.ts";
import { makeWaIngestJob } from "./whatsapp/onboarding/handler.ts";
import { createOnboardingStore } from "./whatsapp/onboarding/store.ts";
import { reportRoutes } from "./reports/routes.ts";
import { reportCommentJobs, reportMaker } from "./reports/wiring.ts";
import { makeWeeklySummaryJob } from "./weekly/job.ts";
import { createWeeklyStore } from "./weekly/store.ts";
import { whatsappRoutes } from "./whatsapp/routes.ts";
import { sendText } from "./whatsapp/send.ts";
import { createWaStore } from "./whatsapp/store.ts";
import { checkTemplates, submitTemplate } from "./whatsapp/template-admin.ts";
import { validateTemplates } from "./whatsapp/templates.ts";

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

/** rate_limit_hit through the system client, for limits with no signed-in user (B23). */
function systemRateLimitHit(db: SupabaseClient): RateLimitHit {
  return async (keyHash, limit, windowS) => {
    const { data, error } = await db.rpc("rate_limit_hit", { p_key_hash: keyHash, p_limit: limit, p_window_s: windowS });
    if (error) throw new Error(`rate_limit_hit: ${error.code ?? "-"}`);
    const row = (Array.isArray(data) ? data[0] : data) as { allowed?: unknown; retry_after_s?: unknown } | undefined;
    if (typeof row?.allowed !== "boolean" || typeof row.retry_after_s !== "number") throw new Error("rate_limit_hit: bad shape");
    return { allowed: row.allowed, retryAfterS: row.retry_after_s };
  };
}

/** What wa.ingest takes from the API env. The entries always pass the key; tests may leave it out. */
interface IngestSettings {
  /** The web app's origin; its /signup page is what an unknown number is sent. */
  webOrigin: string;
  /** RATE_LIMIT_KEY_SECRET. Without it Connect codes aren't claimed. */
  rateKeySecret: string | undefined;
}
const ingestSettings = (env: SystemDeps["env"]): IngestSettings => ({
  webOrigin: env.WEB_ORIGIN,
  rateKeySecret: env.RATE_LIMIT_KEY_SECRET,
});

/** What Connect needs in wa.ingest, over the system client. */
export function buildConnectDeps(db: SupabaseClient, send: ConnectDeps["send"], rateKeySecret: string): ConnectDeps {
  return { store: createClaimStore(db), auth: createAuthAdmin(db), onboarding: createOnboardingStore(db), send, rateLimitHit: systemRateLimitHit(db), rateKeySecret };
}

/** wa.ingest with Connect and the unknown-number reply (B23) and, when wired, the upload path (B20 D10). */
function ingestJob(db: SupabaseClient, wa: WhatsAppEnv, log: Logger, { webOrigin, rateKeySecret }: IngestSettings, uploads?: UploadDeps): JobDefinition {
  const send = sendDeps(db, wa, log);
  return makeWaIngestJob({
    store: createOnboardingStore(db),
    send,
    signupUrl: `${webOrigin}/signup`,
    connect: rateKeySecret === undefined ? undefined : buildConnectDeps(db, send, rateKeySecret),
    uploads,
  });
}

/** The WhatsApp-driven job handlers. Without them the jobs park (D7, D9); see defaultRegistry. */
interface WaJobs { alert: AdminAlertDeps; ingest: JobDefinition; extract?: JobDefinition; summary?: JobDefinition; review?: JobDefinition; weekly: JobDefinition; comment?: ReturnType<typeof reportCommentJobs> }

/** REPORT_COMMENT_ENABLED (B25). A bad value means off: a report never fails for its comment. */
function commentsOn(source: SystemDeps["source"], log: Logger): boolean {
  try {
    return loadReportCommentEnv(source);
  } catch (err) {
    log.warn("report_comments_disabled", { keys: err instanceof EnvError ? [...err.keys] : [] });
    return false;
  }
}

/**
 * Builds the WhatsApp jobs from settings that already loaded. Without the AI settings the books jobs
 * park and wa.ingest marks a connected number's messages `parked`; without WA_MEDIA_HOSTS media can't be
 * downloaded, so those messages park too while extraction and the summary still run. Nothing re-queues a
 * parked message by itself. Unknown numbers are answered and dropped either way. Without
 * the Sunbird settings, or with only one of the two, voice notes are kept and wait (B22 D7).
 */
function waJobs(db: SupabaseClient, wa: WhatsAppEnv, aiEnv: AiEnv | undefined, source: SystemDeps["source"], log: Logger, settings: IngestSettings): WaJobs {
  const alert = alertDeps(db, wa, log);
  // B24: needs only WhatsApp, no model.
  const weekly = makeWeeklySummaryJob({ store: createWeeklyStore(db), messenger: sendDeps(db, wa, log).messenger });
  if (aiEnv === undefined) return { alert, ingest: ingestJob(db, wa, log, settings), weekly };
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
  const now = () => Date.now();
  const comments = commentsOn(source, log);
  const books = buildBooksWiring({ db, wa, ai: aiEnv, media, speech, comments, send: sendDeps(db, wa, log), log, now });
  return { alert, ingest: ingestJob(db, wa, log, settings, books.uploads), extract: books.extract, summary: books.summary, review: books.review, weekly, ...(comments ? { comment: reportCommentJobs({ db, env: aiEnv, now }) } : {}) };
}

export interface SystemDeps {
  env: Pick<ApiEnv, "SUPABASE_URL" | "WEB_ORIGIN"> & Partial<Pick<ApiEnv, "RATE_LIMIT_KEY_SECRET">>;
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
  if (wa !== undefined) jobs = waJobs(db, wa, aiEnv, source, log, ingestSettings(env));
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
  // Kicks ingest (B23 Connect and B20 uploads), notify and extract (ADR-0020), so the summary
  // goes out in under a minute. A password answer extracts inline in ingest, so the AI settings are
  // wired here too; without them the webhook still stores, connects and answers unknown numbers.
  let aiEnv: AiEnv | undefined;
  try {
    aiEnv = loadAiEnv(source);
  } catch (err) {
    log.warn("webhook_ai_disabled", { keys: err instanceof EnvError ? [...err.keys] : [] });
  }
  const jobs = waJobs(db, wa, aiEnv, source, log, ingestSettings(env));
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
 * Builds /v1/account (B23, ADR-0023): web setup. Mounted after the /v1 JWT check. Missing or bad
 * system secrets make it fail closed with the generic 500 and a log naming the keys (SEC-47).
 */
export function buildAccountRoutes({ env, source, log, userDb }: {
  env: Pick<ApiEnv, "SUPABASE_URL" | "RATE_LIMIT_KEY_SECRET" | "CONSENT_VERSION">;
  source: SystemDeps["source"];
  log: Logger;
  userDb: UserDbFactory;
}): Hono<AppEnv> {
  let system;
  try {
    system = loadSystemEnv(source);
  } catch (err) {
    log.error("account_env_invalid", { keys: err instanceof EnvError ? [...err.keys] : [] });
    const broken = new Hono<AppEnv>();
    broken.all("*", (c) => errorResponse(c, "misconfigured"));
    return broken;
  }
  const store = createAccountSetupStore(createSystemDb(env, system), env.CONSENT_VERSION);
  return accountRoutes({ store, userDb, rateLimitKeySecret: env.RATE_LIMIT_KEY_SECRET });
}

/**
 * Builds /v1/whatsapp (B23, ADR-0023): Connect start, status and disconnect. Mounted after the /v1 JWT
 * check. Missing or bad system secrets or WA_BOT_NUMBER make it fail closed, as above (SEC-47).
 */
export function buildConnectRoutes({ env, source, log, userDb, now = () => Date.now() }: {
  env: Pick<ApiEnv, "SUPABASE_URL" | "RATE_LIMIT_KEY_SECRET">;
  source: SystemDeps["source"];
  log: Logger;
  userDb: UserDbFactory;
  /** Tests only: moves the fresh-session clock. */
  now?: () => number;
}): Hono<AppEnv> {
  let system;
  let bot;
  try {
    system = loadSystemEnv(source);
    bot = loadBotEnv(source);
  } catch (err) {
    log.error("connect_env_invalid", { keys: err instanceof EnvError ? [...err.keys] : [] });
    const broken = new Hono<AppEnv>();
    broken.all("*", (c) => errorResponse(c, "misconfigured"));
    return broken;
  }
  const store = createConnectStore(createSystemDb(env, system));
  return connectRoutes({ store, userDb, rateLimitKeySecret: env.RATE_LIMIT_KEY_SECRET, botNumber: bot.WA_BOT_NUMBER, now });
}

/**
 * Builds /v1/businesses/:businessId/reports (B25, ADR-0051). Mounted after the /v1 JWT check. Missing or bad
 * system secrets make it fail closed, as above (SEC-47).
 */
export function buildReportRoutes({ env, source, log, userDb, now = () => Date.now() }: {
  env: Pick<ApiEnv, "SUPABASE_URL" | "RATE_LIMIT_KEY_SECRET">;
  source: SystemDeps["source"];
  log: Logger;
  userDb: UserDbFactory;
  /** Tests only: picks today. */
  now?: () => number;
}): Hono<AppEnv> {
  let system;
  try {
    system = loadSystemEnv(source);
  } catch (err) {
    log.error("reports_env_invalid", { keys: err instanceof EnvError ? [...err.keys] : [] });
    const broken = new Hono<AppEnv>();
    broken.all("*", (c) => errorResponse(c, "misconfigured"));
    return broken;
  }
  const db = createSystemDb(env, system);
  const books = createBooksStore(db);
  return reportRoutes({ make: reportMaker(db, commentsOn(source, log)), business: (id) => books.business(id), userDb, rateLimitKeySecret: env.RATE_LIMIT_KEY_SECRET, now });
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

/**
 * `wa:template` (B24 step 8): sends the country pack's templates to Meta for review, or compares Meta's
 * copy with ours. The token is read here and never returned (SEC-24, SEC-14).
 */
export async function waTemplate({ source, action, fetch }: {
  source: SystemDeps["source"];
  action: "submit" | "check";
  /** Tests only. */
  fetch?: typeof globalThis.fetch;
}): Promise<{ ok: boolean; lines: string[] }> {
  const env = loadTemplateAdminEnv(source);
  const templates = validateTemplates(ugWhatsAppTemplates);
  const deps = { accessToken: env.WHATSAPP_ACCESS_TOKEN, businessAccountId: env.WHATSAPP_BUSINESS_ACCOUNT_ID, graphVersion: env.WHATSAPP_GRAPH_VERSION, fetch };
  if (action === "check") {
    const { ready, lines } = await checkTemplates(deps, templates.values());
    return { ok: ready, lines };
  }
  const lines: string[] = [];
  for (const t of templates.values()) lines.push(await submitTemplate(deps, t));
  return { ok: true, lines };
}
