// B23 · POST /v1/auth/wa/{start,status,redeem} (ADR-0022, flows §4). No session needed: these make
// one. Mounted before the /v1 JWT check. The global origin guard and body limit still apply.
// Every call spends a per-IP budget for its route first (SEC-04, V112).
import { Hono, type Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  WaSigninRedeemRequest,
  type WaSigninRedeemResponse,
  type WaSigninStartResponse,
  WaSigninStatusRequest,
  type WaSigninStatusResponse,
} from "@kitabo/contracts";
import type { z } from "zod";
import type { AppEnv } from "../../context.ts";
import { ApiError } from "../../errors.ts";
import { LIMITS, rateKey, type Limit } from "../../limits.ts";
import type { Logger } from "../../log.ts";
import { CODE_TTL_S, formatCode, newCode, newSecret, sha256, waMeUrl } from "./wa-signin.ts";

export type RedeemOutcome = { outcome: "ok"; userId: string } | { outcome: "other_device" | "invalid" };

/** The four database calls (private.web_signin_*), over hashes only. */
export interface WebSigninStore {
  /** Null when the code hash is taken. */
  start(codeHash: Buffer, secretHash: Buffer, expiresAt: Date): Promise<string | null>;
  claim(codeHash: Buffer, userId: string, linkHash: Buffer, linkExpiresAt: Date): Promise<boolean>;
  status(id: string, secretHash: Buffer): Promise<WaSigninStatusResponse["status"]>;
  redeem(linkHash: Buffer, secretHash: Buffer): Promise<RedeemOutcome>;
}

export class WebSigninStoreError extends Error {
  override name = "WebSigninStoreError";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex = (b: Buffer) => `\\x${b.toString("hex")}`;

export function createWebSigninStore(db: SupabaseClient): WebSigninStore {
  const call = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new WebSigninStoreError(`${fn}: ${error.code ?? "-"}`);
    return data;
  };
  return {
    async start(codeHash, secretHash, expiresAt) {
      const id = await call("web_signin_start", { p_code_hash: hex(codeHash), p_secret_hash: hex(secretHash), p_code_expires_at: expiresAt.toISOString() });
      if (id === null) return null;
      if (typeof id !== "string" || !UUID.test(id)) throw new WebSigninStoreError("web_signin_start: bad shape");
      return id;
    },
    async claim(codeHash, userId, linkHash, linkExpiresAt) {
      const ok = await call("web_signin_claim", { p_code_hash: hex(codeHash), p_user_id: userId, p_link_hash: hex(linkHash), p_link_expires_at: linkExpiresAt.toISOString() });
      if (typeof ok !== "boolean") throw new WebSigninStoreError("web_signin_claim: bad shape");
      return ok;
    },
    async status(id, secretHash) {
      const s = await call("web_signin_status", { p_id: id, p_secret_hash: hex(secretHash) });
      if (s !== "waiting" && s !== "link_sent" && s !== "expired") throw new WebSigninStoreError("web_signin_status: bad shape");
      return s;
    },
    async redeem(linkHash, secretHash) {
      const r = (await call("web_signin_redeem", { p_link_hash: hex(linkHash), p_secret_hash: hex(secretHash) })) as { outcome?: unknown; user_id?: unknown } | null;
      if (r?.outcome === "ok" && typeof r.user_id === "string" && UUID.test(r.user_id)) return { outcome: "ok", userId: r.user_id };
      if (r?.outcome === "other_device" || r?.outcome === "invalid") return { outcome: r.outcome };
      throw new WebSigninStoreError("web_signin_redeem: bad shape");
    },
  };
}

/**
 * The caller's IP: Vercel overwrites x-forwarded-for and sets x-vercel-forwarded-for, so neither can
 * be spoofed there (V112). Off Vercel the reverse proxy must set x-forwarded-for. Without any, all
 * such callers share one budget: stricter, never looser.
 */
export function clientIp(c: Context): string {
  const raw = c.req.header("x-vercel-forwarded-for") ?? c.req.header("x-forwarded-for") ?? c.req.header("x-real-ip") ?? "";
  const first = raw.split(",")[0]?.trim() ?? "";
  return first === "" ? "unknown" : first.slice(0, 64);
}

export interface WaSigninRouteDeps {
  store: WebSigninStore;
  /** private.rate_limit_hit through the system client. */
  rateLimitHit(keyHash: string, limit: number, windowS: number): Promise<{ allowed: boolean; retryAfterS: number }>;
  /** AuthAdmin.mintSigninHash (D4). */
  mint(userId: string): Promise<string>;
  rateKeySecret: string;
  signinNumber: string;
  log: Logger;
  now: () => number;
}

/** Draws again on the (2^-40) chance a code hash is already in use. */
const START_TRIES = 3;

export function waSigninRoutes(deps: WaSigninRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const ipLimit = (route: string, l: Limit) =>
    createMiddleware<AppEnv>(async (c, next) => {
      let r;
      try {
        r = await deps.rateLimitHit(await rateKey(deps.rateKeySecret, `signin-${route}-ip`, clientIp(c)), l.limit, l.windowS);
      } catch (err) {
        // Fail closed, like the user limits.
        throw new ApiError("rate_limit_unavailable", { detail: "signin rate_limit_hit failed", cause: err });
      }
      if (!r.allowed) throw new ApiError("rate_limited", { retryAfterS: r.retryAfterS });
      c.header("Cache-Control", "no-store");
      await next();
    });
  app.use("/start", ipLimit("start", LIMITS.signinIp));
  app.use("/redeem", ipLimit("redeem", LIMITS.signinIp));
  app.use("/status", ipLimit("status", LIMITS.signinStatusIp));

  async function body<T extends z.ZodType>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      throw new ApiError("invalid_request", { detail: "body is not JSON" });
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new ApiError("invalid_request", { detail: "body does not match the schema" });
    return parsed.data;
  }

  app.post("/start", async (c) => {
    for (let i = 0; i < START_TRIES; i++) {
      const code = newCode();
      const secret = newSecret();
      const expiresAt = new Date(deps.now() + CODE_TTL_S * 1000);
      const id = await deps.store.start(sha256("code", code), sha256("secret", secret), expiresAt);
      if (id === null) continue;
      const res: WaSigninStartResponse = {
        signin_id: id,
        code: formatCode(code),
        wa_me_url: waMeUrl(deps.signinNumber, code),
        browser_secret: secret,
        expires_at: expiresAt.toISOString(),
      };
      return c.json(res);
    }
    throw new ApiError("internal", { detail: "web_signin_start: no free code" });
  });

  app.post("/status", async (c) => {
    const req = await body(c, WaSigninStatusRequest);
    const res: WaSigninStatusResponse = { status: await deps.store.status(req.signin_id, sha256("secret", req.browser_secret)) };
    return c.json(res);
  });

  app.post("/redeem", async (c) => {
    const req = await body(c, WaSigninRedeemRequest);
    const r = await deps.store.redeem(sha256("link", req.link_token), sha256("secret", req.browser_secret));
    if (r.outcome !== "ok") throw new ApiError(r.outcome === "other_device" ? "link_other_device" : "link_invalid");
    let tokenHash: string;
    try {
      tokenHash = await deps.mint(r.userId);
    } catch (err) {
      // The row is already redeemed: the user starts again (plan: failure modes). Class only in the log.
      throw new ApiError("signin_unavailable", { detail: `mint failed: ${err instanceof Error ? err.name : "unknown"}`, cause: err });
    }
    const res: WaSigninRedeemResponse = { token_hash: tokenHash, type: "magiclink" };
    return c.json(res);
  });

  return app;
}
