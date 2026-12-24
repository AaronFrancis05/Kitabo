// Rate-limit budgets (SEC-04). Config, not env: changing one is a reviewed code change.
export interface Limit {
  limit: number;
  windowS: number;
}

export const LIMITS = {
  userRead: { limit: 120, windowS: 60 },
  userWrite: { limit: 30, windowS: 60 },
  /** Connect WhatsApp codes per person (B23, ADR-0023). */
  connectStart: { limit: 5, windowS: 15 * 60 },
  /** Codes that did not work, per WhatsApp number; past it the bot stays quiet (B23, ADR-0023). */
  connectFail: { limit: 5, windowS: 60 * 60 },
  /** New report PDFs per shop; one that already exists costs nothing (B25). */
  reportNew: { limit: 10, windowS: 60 * 60 },
  business: { limit: 600, windowS: 60 },
} as const satisfies Record<string, Limit>;

/** HMAC-SHA256(secret, "<scope>:<id>") as hex, so rate_limits holds no raw ids (ADR-0015). */
export async function rateKey(secret: string, scope: string, id: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${scope}:${id}`)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}
