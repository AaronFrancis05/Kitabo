// B23 · Pure pieces of the web sign-in that starts in WhatsApp (ADR-0022): the code, the secrets,
// their hashes, the URLs and the bot's replies. No I/O and no clock. Codes, secrets and link tokens
// never leave this process in plain form except to their one recipient (invariant 12): the database
// gets sha256() of them, logs get nothing.
import { createHash, randomBytes } from "node:crypto";

/** Crockford base32: no I, L, O or U, so a code survives being read aloud or retyped. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LEN = 8;
/** How long each piece lives (D1). */
export const CODE_TTL_S = 10 * 60;
export const LINK_TTL_S = 5 * 60;
/** Product rule: every WhatsApp reply stays under 600 characters. */
export const REPLY_MAX = 600;

/** The text the `wa.me` link types in for the member; parseCode reads it back. */
const PREFILL = "Kitabo sign-in code";

/** 8 Crockford characters, canonical (no dash). Always holds at least one digit and one letter (see parseCode). */
export function newCode(rand: (n: number) => Uint8Array = randomBytes): string {
  for (;;) {
    // 256 is a multiple of 32, so `b & 31` is uniform.
    const code = Array.from(rand(CODE_LEN), (b) => ALPHABET[b & 31]).join("");
    if (/[0-9]/.test(code) && /[A-Z]/.test(code)) return code;
  }
}

/** XXXX-XXXX, as the browser shows it. */
export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

const CONFUSABLE: Readonly<Record<string, string>> = { I: "1", L: "1", O: "0" };
const BODY = /^([0-9A-Z]{4})[\s-]*([0-9A-Z]{4})$/;
const PREFIXED = /^kitabo\s+sign[\s-]?in(?:\s+code)?\s*:?\s*/i;

/**
 * The canonical code in a WhatsApp text, or null. The whole message must be the code: either the
 * pre-filled "Kitabo sign-in code XXXX-XXXX", or a bare code with its separator holding at least one
 * digit and one letter, so ordinary words ("HELP DESK", "RECEIPTS") are never taken for a code and
 * swallowed. Case, spaces and dashes are ignored; I and L read as 1, O as 0.
 */
export function parseCode(text: string): string | null {
  let s = text.normalize("NFKC").trim();
  if (s.length > 64) return null;
  const prefixed = PREFIXED.exec(s);
  if (prefixed) s = s.slice(prefixed[0].length);
  s = s.toUpperCase();
  const m = BODY.exec(s);
  if (!m) return null;
  if (!prefixed && (!/[\s-]/.test(s) || !/[0-9]/.test(s) || !/[A-Z]/.test(s))) return null;
  const code = (m[1]! + m[2]!).replace(/[ILO]/g, (c) => CONFUSABLE[c]!);
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(code) ? code : null;
}

/** 32 random bytes, base64url: the browser secret and the link token. */
export const newSecret = (rand: (n: number) => Uint8Array = randomBytes) => Buffer.from(rand(32)).toString("base64url");

/** SHA-256 with a purpose label, so a code can never match a secret's hash. Returns 32 bytes. */
export function sha256(purpose: "code" | "secret" | "link", value: string): Buffer {
  return createHash("sha256").update(`kitabo.wa-signin.${purpose}\0${value}`).digest();
}

/** Where the member's tap lands: F04's page reads the token from the fragment, which no server or log sees. */
export const linkUrl = (webOrigin: string, token: string) => `${webOrigin}/auth/wa#t=${token}`;

/** Opens WhatsApp at the bot with the code already typed. */
export const waMeUrl = (number: string, code: string) =>
  `https://wa.me/${number}?text=${encodeURIComponent(`${PREFILL} ${formatCode(code)}`)}`;

/** The one reply with a link. The link message is the sign-in notice too (D1). */
export const linkReply = (url: string) =>
  `Here is your Kitabo sign-in link. Open it on the same device where you started. It works once, for 5 minutes:\n${url}\n\nDidn't try to sign in? Don't open or share this link.`;

/** The same reply for every failure, so it says nothing about why (ADR-0022 §3). */
export const failReply =
  "That sign-in code didn't work. It may be mistyped, used or expired. Start again on the Kitabo website to get a new code.";
