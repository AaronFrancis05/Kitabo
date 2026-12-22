// Rate-limit budgets (SEC-04). Config, not env: changing one is a reviewed code change.
export interface Limit {
  limit: number;
  windowS: number;
}

export const LIMITS = {
  userRead: { limit: 120, windowS: 60 },
  userWrite: { limit: 30, windowS: 60 },
  business: { limit: 600, windowS: 60 },
  /** B23: /v1/auth/wa/start and /redeem, each per client IP (V112). */
  signinIp: { limit: 10, windowS: 15 * 60 },
  /** B23: /v1/auth/wa/status polling, per client IP: about one poll every 3 s for a whole code's life. */
  signinStatusIp: { limit: 300, windowS: 15 * 60 },
  /** B23 D1: sign-in links sent to one account. */
  signinLink: { limit: 5, windowS: 15 * 60 },
} as const satisfies Record<string, Limit>;

/** HMAC-SHA256(secret, "<scope>:<id>") as hex, so rate_limits holds no raw ids (ADR-0015). */
export async function rateKey(secret: string, scope: string, id: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${scope}:${id}`)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}
