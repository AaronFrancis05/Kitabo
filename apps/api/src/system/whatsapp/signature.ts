// Verifies Meta's X-Hub-Signature-256 over the raw request bytes before anything parses them
// (invariant 11, SEC-01, V79). The compare is constant time over two 32-byte buffers.
import { createHmac, timingSafeEqual } from "node:crypto";

export const WA_SIGNATURE_HEADER = "x-hub-signature-256";
const HEADER = /^sha256=([0-9a-f]{64})$/;

/** `sha256=<hex HMAC-SHA256(appSecret, body)>`: the header value Meta sends. */
export function signWhatsApp(appSecret: string, body: Uint8Array | string): string {
  return `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`;
}

/** True only for a well-formed header whose HMAC matches the exact bytes received. */
export function verifySignature(appSecret: string, body: Uint8Array, header: string | undefined | null): boolean {
  if (!header) return false;
  const m = HEADER.exec(header.trim().toLowerCase());
  if (!m) return false;
  const given = Buffer.from(m[1]!, "hex");
  const expected = createHmac("sha256", appSecret).update(body).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}
