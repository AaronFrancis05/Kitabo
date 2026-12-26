import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { HealthResponse } from "@kitabo/contracts";
import type { AppEnv } from "./context.ts";
import type { ApiEnv } from "./env.ts";
import { ApiError, errorResponse } from "./errors.ts";
import type { Logger } from "./log.ts";
import { accessLog } from "./middleware/access-log.ts";
import { auth, type JwksGetter } from "./middleware/auth.ts";
import { originGuard } from "./middleware/origin-guard.ts";
import { requestId } from "./middleware/request-id.ts";
import { legalRoutes } from "./routes/legal.ts";
import { meRoutes } from "./routes/me.ts";
import { transactionRoutes } from "./routes/transactions.ts";
import type { UserDbFactory } from "./db.ts";
import type { Runtime } from "./runtime.ts";

/** Request bodies above this are refused with 413 (SEC-46). */
export const MAX_BODY_BYTES = 1024 * 1024;

export interface AppDeps {
  env: ApiEnv;
  runtime: Runtime;
  log: Logger;
  /** Verification keys for access tokens: remoteJwks() in the entries, a local set in tests. */
  jwks: JwksGetter;
  /** Per-request database as the user: supabaseUserDb() in the entries, a fake in unit tests. */
  userDb: UserDbFactory;
  /**
   * /internal (pg_cron's signed drain), built by system/index.ts in the entries (D17). It has its
   * own signature check and body limit, and no JWT auth. Absent in tests that don't need it.
   */
  internal?: Hono<AppEnv>;
  /**
   * /webhooks (Meta's WhatsApp webhook, B18), built by system/index.ts. It verifies its own
   * signature and sets its own 4 MB body limit (Meta sends up to 3 MB, V80).
   */
  webhooks?: Hono<AppEnv>;
  /**
   * /v1/account (B23 web setup, ADR-0023), built by system/index.ts: its database call needs the
   * system client. Mounted after the /v1 JWT check; it takes the person from the token only.
   */
  account?: Hono<AppEnv>;
  /**
   * /v1/whatsapp (B23 Connect WhatsApp: start, status, disconnect), built by system/index.ts for the
   * same reason and mounted the same way. Not /webhooks, which is Meta's side.
   */
  whatsapp?: Hono<AppEnv>;
  /** /v1/businesses/:businessId/reports (B25), built by system/index.ts and mounted the same way. */
  reports?: Hono<AppEnv>;
}

/** Builds the API. Reads no env and no platform globals: the entries inject both. */
export function createApp({ env, log, jwks, userDb, internal, webhooks, account, whatsapp, reports }: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("*", requestId());
  app.use("*", accessLog(log));
  // A JSON API: no content to render, frame or script (SEC-12, API half). HSTS + nosniff are defaults.
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      permissionsPolicy: { camera: false, microphone: false, geolocation: false, payment: false },
    }),
  );
  app.use(
    "*",
    cors({
      origin: env.WEB_ORIGIN,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowHeaders: ["Authorization", "Content-Type"],
      exposeHeaders: ["X-Request-Id", "Retry-After"],
      maxAge: 600,
      credentials: false,
    }),
  );
  const defaultLimit = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => errorResponse(c, "payload_too_large") });
  // /webhooks/* sets its own, larger limit before reading a byte.
  app.use("*", (c, next) => (c.req.path.startsWith("/webhooks/") ? next() : defaultLimit(c, next)));
  app.use("*", originGuard(env.WEB_ORIGIN));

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

  // B19 D5: public draft terms and privacy text, linked from the WhatsApp consent message.
  app.route("/legal", legalRoutes(env.CONSENT_VERSION));

  // Everything else under /v1 needs a verified user, before params are read or a query runs.
  app.use("/v1/*", auth(env.SUPABASE_URL, jwks));
  app.route("/v1", transactionRoutes(env, userDb));
  app.route("/v1", meRoutes(env, userDb));
  if (account) app.route("/v1/account", account);
  if (whatsapp) app.route("/v1/whatsapp", whatsapp);
  if (reports) app.route("/v1/businesses/:businessId/reports", reports);

  if (internal) app.route("/internal", internal);
  if (webhooks) app.route("/webhooks", webhooks);

  app.notFound((c) => errorResponse(c, "not_found"));
  // No stack traces, SQL or internals in responses (SEC-16).
  app.onError((err, c) => {
    const reqLog = c.get("log") ?? log;
    if (err instanceof ApiError) {
      // detail is for us, never the client; it still passes through scrub().
      reqLog.warn("api_error", { code: err.code, detail: err.detail ?? null });
      if (err.retryAfterS !== undefined) c.header("Retry-After", String(err.retryAfterS));
      return errorResponse(c, err.code);
    }
    if (err instanceof HTTPException && err.status === 413) return errorResponse(c, "payload_too_large");
    // Class only: a message can carry SQL, phones or tokens (SEC-14, SEC-16).
    reqLog.error("unhandled_error", { error_class: err.name });
    return errorResponse(c, "internal");
  });

  return app;
}
