// WhatsApp identity (ADR-0018): a person's address is their BSUID; a phone is only ever kept as
// HMAC-SHA256(PHONE_HASH_PEPPER, "phone:" + E.164) hex plus a `2567XXXXX123` mask (dom §9).
// B19 and B23 must hash through phoneHash() so the same phone always gives the same hash (D11).
import { createHmac } from "node:crypto";

/** `<ISO country>.<up to 128 alphanumerics>` (V82); the same check as the database's. */
export const BSUID = /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/;

/** Meta's `wa_id` / `from`: the phone's digits, country code first, no `+`. */
const WA_ID = /^[1-9][0-9]{6,14}$/;

export function isBsuid(v: unknown): v is string {
  return typeof v === "string" && BSUID.test(v);
}

/** Normalises a wa_id (`256712345123` or `+256712345123`) to E.164, or null if it isn't one. */
export function toE164(waId: string): string | null {
  const digits = waId.startsWith("+") ? waId.slice(1) : waId;
  return WA_ID.test(digits) ? `+${digits}` : null;
}

/** Hex HMAC over "phone:" + E.164 (ADR-0015's "<scope>:<id>" form). */
export function phoneHash(pepper: string, e164: string): string {
  return createHmac("sha256", pepper).update(`phone:${e164}`, "utf8").digest("hex");
}

/** `+256712345123` → `2567XXXXX123`: the first 4 digits, X for the middle, the last 3. */
export function phoneMask(e164: string): string {
  const d = e164.replace(/^\+/, "");
  return `${d.slice(0, 4)}${"X".repeat(Math.max(1, d.length - 7))}${d.slice(-3)}`;
}

/**
 * A counterparty name as its key sees it (B21 D6): NFKC, lower case, punctuation and runs of space
 * folded to one space, trimmed. "Mukasa  Traders." and "MUKASA TRADERS" fold the same.
 */
export function foldName(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Hex HMAC over "cpname:" + the folded name, or null when nothing is left to key (B21 D6). */
export function counterpartyNameKey(pepper: string, name: string): string | null {
  const f = foldName(name);
  return f === "" ? null : createHmac("sha256", pepper).update(`cpname:${f}`, "utf8").digest("hex");
}

export interface PhoneIdentity {
  phone_hash: string;
  phone_masked: string;
}

/** Hash and mask a wa_id, or null when it isn't a phone (never stored raw either way). */
export function phoneIdentity(pepper: string, waId: string | undefined | null): PhoneIdentity | null {
  if (!waId) return null;
  const e164 = toE164(waId);
  return e164 ? { phone_hash: phoneHash(pepper, e164), phone_masked: phoneMask(e164) } : null;
}
