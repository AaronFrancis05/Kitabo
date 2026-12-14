// Verifies an internal (pg_cron → API) request before anything parses its body (SEC-36, invariant 11).
// The signature is hex HMAC-SHA256 over "<ts>.<nonce>.<raw body>", compared in constant time;
// the timestamp must be within ±60 s and the nonce unseen in the last 5 minutes. Every failure
// is the same generic 401, so a caller learns nothing about which check failed.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";
import { ApiError } from "../errors.ts";

export const TS_HEADER = "x-kitabo-timestamp";
export const NONCE_HEADER = "x-kitabo-nonce";
export const SIGNATURE_HEADER = "x-kitabo-signature";
export const MAX_SKEW_S = 60;

const TS = /^\d{1,12}$/;
const NONCE = /^[0-9a-f]{32,128}$/;
const SIG = /^[0-9a-f]{64}$/;

/** Hex HMAC-SHA256 over "<ts>.<nonce>.<body>": the same string private.drain_sign() signs. */
export function signInternal(secret: string, ts: number | string, nonce: string, body: string): string {
  return createHmac("sha256", secret).update(`${ts}.${nonce}.${body}`, "utf8").digest("hex");
}

export interface InternalAuthOptions {
  secret: string;
  /** Records the nonce; false if it was already seen (private.drain_nonce_use). */
  useNonce: (nonce: string) => Promise<boolean>;
  now: () => number;
}

export function internalAuth({ secret, useNonce, now }: InternalAuthOptions) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const deny = (detail: string) => new ApiError("unauthorized", { detail: `internal auth: ${detail}` });
    const ts = c.req.header(TS_HEADER);
    const nonce = c.req.header(NONCE_HEADER);
    const sig = c.req.header(SIGNATURE_HEADER);
    if (!ts || !nonce || !sig || !TS.test(ts) || !NONCE.test(nonce) || !SIG.test(sig)) throw deny("missing or malformed header");
    if (Math.abs(Math.floor(now() / 1000) - Number(ts)) > MAX_SKEW_S) throw deny("timestamp outside window");

    // The raw text, exactly as signed. Hono caches it, so the route can read it again.
    const body = await c.req.text();
    const expected = Buffer.from(signInternal(secret, ts, nonce, body), "hex");
    const given = Buffer.from(sig, "hex"); // 32 bytes: SIG fixed the length
    if (!timingSafeEqual(expected, given)) throw deny("bad signature");

    // Last, so a forged request can't fill the nonce table.
    if (!(await useNonce(nonce))) throw deny("nonce reused");
    await next();
  });
}
