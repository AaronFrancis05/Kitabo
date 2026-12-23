// B23 · Pure pieces of Connect WhatsApp (ADR-0023 §2): the code, its hash, the wa.me link and
// the bot's words. No I/O and no clock. A code never leaves this process in plain form except to the person who started it
// (invariant 12): the database gets sha256() of it, logs get nothing. Moved from the ADR-0022 sign-in.
import { createHash, randomBytes } from "node:crypto";

/** Crockford base32: no I, L, O or U, so a code survives being read aloud or retyped. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LEN = 8;
/** How long a code lives (ADR-0023 §2). */
export const CODE_TTL_S = 10 * 60;
/** Product rule: every WhatsApp reply stays under 600 characters. */
export const REPLY_MAX = 600;

/** The text the `wa.me` link types in before the code (ADR-0023 §2); parseCode reads it back. */
const PREFILL = "Connect";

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
const PREFIXED = /^(?:kitabo\s+)?connect(?:\s+code)?\s*:?\s*/i;

/**
 * The canonical code in a WhatsApp text, or null. The whole message must be the code: either the
 * pre-filled "Connect XXXX-XXXX", or a bare code with its separator holding at least one digit and
 * one letter, so ordinary words ("HELP DESK", "RECEIPTS") are never taken for a code and swallowed.
 * Case, spaces and dashes are ignored; I and L read as 1, O as 0.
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

/**
 * Whether the text says "Connect". A bare code can also be a book entry ("Soap 5000", "Rice 8000"), so
 * the claim treats one that matches nothing, from a number with a shop, as an ordinary message.
 */
export const saysConnect = (text: string) => PREFIXED.test(text.normalize("NFKC").trim());

/** SHA-256 of a code with a purpose label, so it can't match any other hash Kitabo keeps. Returns 32 bytes. */
export function sha256(purpose: "code", value: string): Buffer {
  return createHash("sha256").update(`kitabo.wa-connect.${purpose}\0${value}`).digest();
}

/** Opens WhatsApp at the bot with "Connect XXXX-XXXX" already typed. */
export const waMeUrl = (number: string, code: string) =>
  `https://wa.me/${number}?text=${encodeURIComponent(`${PREFILL} ${formatCode(code)}`)}`;

/** `aisha@gmail.com` → `a•••@gmail.com`. Made when the message is sent, never stored or logged. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) throw new Error("maskEmail: not an email address");
  return `${[...email][0]}•••${email.slice(at)}`;
}

/** The shop's name is the account holder's own text: invisible and direction-changing characters go. */
const plain = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").replace(/\s+/gu, " ").trim();

/** The Yes/No question (SEC-19): it names the account and the shop, so a tricked person can see whose they are. */
export const confirmReply = (maskedEmail: string, shop: string) =>
  `Connect this WhatsApp to the Kitabo account ${maskedEmail} (shop: ${plain(shop)})?\n\nOnly say yes if this is your own account.`;

/** The two buttons under confirmReply. Their ids carry the code row's id, never the code. */
export const confirmButtons = (connectId: string) => [
  { id: `cx:${connectId}:y`, title: "Yes, connect" },
  { id: `cx:${connectId}:n`, title: "No" },
];
const TAP = /^cx:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([yn])$/;

/** A button id we issued, read back. Null for any other button. */
export function parseTap(buttonId: string): { connectId: string; yes: boolean } | null {
  const m = TAP.exec(buttonId);
  return m ? { connectId: m[1]!, yes: m[2] === "y" } : null;
}

export const REPLIES = {
  connected: "Connected. Send a statement, a receipt photo or a voice note.",
  declined: "OK, not connected.",
  already_same: "This WhatsApp is already connected.",
  /** No tapped after Yes: the link stands, and only the web page can end it. */
  still_connected: "This WhatsApp is already connected. You can disconnect it on the Kitabo web page.",
  already_other: "This WhatsApp is connected to another Kitabo account. Disconnect it there first.",
  /** Unknown, expired, used or someone else's: one answer, so it tells a guesser nothing (SEC-21). */
  invalid: "That code didn't work. Get a new one on the Kitabo web page.",
  /** We failed, after every retry. True whether or not the link was made. */
  trouble: "Something went wrong on our side. Check the Kitabo web page, and get a new code there if this WhatsApp isn't connected.",
} as const;
