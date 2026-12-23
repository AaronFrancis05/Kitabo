// Test-only RFC 6238 TOTP (HMAC-SHA1, 30 s step, 6 digits, the Supabase Auth defaults) on node:crypto,
// so a test can pass a real MFA challenge on local GoTrue (B23 step 9). Not shipped.
import { createHmac } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Decode(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const i = BASE32.indexOf(ch);
    if (i < 0) throw new Error("totp: bad base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The code for `key` at `atMs` (RFC 4226 dynamic truncation over the 30 s counter). */
export function totp(key: Buffer, atMs: number = Date.now(), digits = 6, stepS = 30): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 1000 / stepS)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const off = mac[mac.length - 1]! & 0x0f;
  const bin = (mac.readUInt32BE(off) & 0x7fffffff) % 10 ** digits;
  return bin.toString().padStart(digits, "0");
}
