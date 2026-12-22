import { createMiddleware } from "hono/factory";
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { AmrEntry, AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";

/** Resolves a token's verification key. Remote JWKS in the entries, a local key set in tests. */
export type JwksGetter = JWTVerifyGetKey;

/** The project's JWKS (V61, V62). jose caches it and refetches on an unknown kid. */
export function remoteJwks(supabaseUrl: string): JwksGetter {
  return createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`), { timeoutDuration: 3000 });
}

class KeySourceUnavailable extends Error {
  override name = "KeySourceUnavailable";
}

// A token whose kid is unknown is the caller's problem (401); anything else from the key
// source (network, timeout, a bad JWKS document) is ours (503), so an outage isn't
// mistaken for bad tokens.
function guarded(getKey: JwksGetter): JwksGetter {
  return async (header, token) => {
    try {
      return await getKey(header, token);
    } catch (err) {
      if (err instanceof errors.JWKSNoMatchingKey || err instanceof errors.JWKSMultipleMatchingKeys) throw err;
      throw new KeySourceUnavailable("key source unavailable", { cause: err });
    }
  };
}

const BEARER = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AMR_METHOD = /^[a-z0-9_/-]{1,40}$/;
const AMR_MAX = 16;

/**
 * Supabase's `amr` claim, `[{ method, timestamp }]` (epoch seconds), read from a token that is
 * already verified. Malformed entries are dropped rather than refused: a missing entry can only make
 * a guarded route ask for a new sign-in, never let one through (B23 D7).
 */
export function parseAmr(claim: unknown): AmrEntry[] {
  if (!Array.isArray(claim)) return [];
  const out: AmrEntry[] = [];
  for (const e of claim.slice(0, AMR_MAX)) {
    const { method, timestamp } = (e ?? {}) as { method?: unknown; timestamp?: unknown };
    if (typeof method === "string" && AMR_METHOD.test(method) && Number.isSafeInteger(timestamp) && (timestamp as number) > 0) {
      out.push({ method, at: timestamp as number });
    }
  }
  return out;
}

/**
 * Verifies the Supabase access token before anything else reads the request (invariant 11).
 * Asymmetric algorithms only, so an HS256 token can't be forged with a known secret.
 * Every failure is the same 401 body; the reason goes only to the log.
 */
export function auth(supabaseUrl: string, getKey: JwksGetter) {
  const key = guarded(getKey);
  const issuer = `${supabaseUrl}/auth/v1`;
  return createMiddleware<AppEnv>(async (c, next) => {
    const m = BEARER.exec(c.req.header("authorization") ?? "");
    if (!m) throw new ApiError("unauthorized", { detail: "missing or malformed bearer" });
    const token = m[1]!;
    let sub: unknown;
    let role: unknown;
    let amr: unknown;
    let aal: unknown;
    let appMeta: unknown;
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: ["ES256", "RS256"],
        issuer,
        audience: "authenticated",
        requiredClaims: ["exp", "sub"],
      });
      sub = payload.sub;
      role = payload.role;
      amr = payload.amr;
      aal = payload.aal;
      appMeta = payload.app_metadata;
    } catch (err) {
      if (err instanceof KeySourceUnavailable) throw new ApiError("auth_unavailable", { detail: "jwks fetch failed", cause: err });
      const reason = err instanceof errors.JOSEError ? err.code : "verify_failed";
      throw new ApiError("unauthorized", { detail: reason });
    }
    if (typeof sub !== "string" || !UUID.test(sub) || role !== "authenticated") {
      throw new ApiError("unauthorized", { detail: "bad sub or role claim" });
    }
    const appRole = (appMeta as { role?: unknown } | null | undefined)?.role;
    c.set("user", {
      id: sub,
      token,
      amr: parseAmr(amr),
      aal: aal === "aal1" || aal === "aal2" ? aal : null,
      appRole: typeof appRole === "string" && appRole.length <= 40 ? appRole : null,
    });
    await next();
  });
}
