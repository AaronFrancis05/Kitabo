// Turns a verified, parsed webhook into the input of private.wa_store_batch (D3, D5).
// Phones become hash + mask, names and usernames are dropped, bodies and media ids stay.
// Nothing here takes a business_id: the store has no place for one (SEC-26).
import { isBsuid, phoneIdentity } from "./identity.ts";
import { WaMessage, WaMessagesValue, WaStatus, type WaWebhook } from "./payload.ts";

export interface StoreContact {
  wa_user_id: string;
  phone_hash?: string;
  phone_masked?: string;
}
export interface StoreMessage {
  wa_message_id: string;
  wa_user_id: string;
  phone_number_id: string;
  type: string;
  sent_at: string;
  payload: Record<string, unknown>;
}
export interface StoreStatus {
  wa_message_id: string;
  status: string;
  category?: string;
  pricing_type?: string;
  error_code?: string;
}
export interface StoreUserChange {
  previous_user_id: string;
  wa_user_id: string;
}
export interface StoreBatch {
  contacts: StoreContact[];
  messages: StoreMessage[];
  statuses: StoreStatus[];
  user_changes: StoreUserChange[];
}
export interface RedactResult {
  batch: StoreBatch;
  /** Items we can't store: another field, a bad shape, no BSUID, an unknown status. */
  ignored: number;
}

const STATUSES = new Set(["sent", "delivered", "read", "played", "failed"]);
// Values that hold a phone: replaced by `<key>_hash` + `<key>_masked`.
const PHONE_KEYS = new Set(["wa_id", "from", "recipient_id", "phone"]);
// Values that name a person: dropped.
const NAME_KEYS = new Set(["profile", "name", "username", "formatted_name", "first_name", "last_name", "middle_name"]);
// The sender is the row's wa_user_id column; a business_id never comes from a payload (SEC-26).
const SENDER_KEYS = new Set(["from_user_id", "business_id"]);
const TYPE = /^[a-z_]{1,32}$/;
const SLUG = /^[a-z_]{1,40}$/;
const ERROR_CODE = /^[0-9A-Za-z_]{1,32}$/;
const MAX_PAYLOAD_BYTES = 60_000;

function redactValue(v: unknown, pepper: string, depth: number): unknown {
  if (depth > 8) return "[depth]";
  if (Array.isArray(v)) return v.map((x) => redactValue(x, pepper, depth + 1));
  if (v === null || typeof v !== "object") return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (NAME_KEYS.has(k) || SENDER_KEYS.has(k)) continue;
    if (PHONE_KEYS.has(k)) {
      const id = typeof x === "string" ? phoneIdentity(pepper, x) : null;
      if (id) {
        out[`${k}_hash`] = id.phone_hash;
        out[`${k}_masked`] = id.phone_masked;
      }
      continue;
    }
    out[k] = redactValue(x, pepper, depth + 1);
  }
  return out;
}

/** A deep copy with phones hashed and masked and names dropped. Exported for tests. */
export function redactObject(v: Record<string, unknown>, pepper: string): Record<string, unknown> {
  return redactValue(v, pepper, 0) as Record<string, unknown>;
}

function slug(v: string | undefined, re: RegExp): string | undefined {
  const s = v?.toLowerCase();
  return s && re.test(s) ? s : undefined;
}

export function toStoreBatch(hook: WaWebhook, pepper: string): RedactResult {
  const batch: StoreBatch = { contacts: [], messages: [], statuses: [], user_changes: [] };
  const contacts = new Map<string, StoreContact>();
  let ignored = 0;

  for (const entry of hook.entry) {
    for (const change of entry.changes) {
      const parsed = change.field === "messages" ? WaMessagesValue.safeParse(change.value) : null;
      if (!parsed?.success) {
        ignored += 1;
        continue;
      }
      const value = parsed.data;
      // wa_id → BSUID from the contacts list, for messages that carry only `from`.
      const bsuidByWaId = new Map<string, string>();
      for (const c of value.contacts ?? []) {
        if (!isBsuid(c.user_id)) continue;
        if (c.wa_id) bsuidByWaId.set(c.wa_id, c.user_id);
        const phone = phoneIdentity(pepper, c.wa_id);
        const prev = contacts.get(c.user_id);
        contacts.set(c.user_id, { wa_user_id: c.user_id, ...(phone ?? {}), ...(prev?.phone_hash ? prev : {}) });
      }

      for (const raw of value.messages ?? []) {
        const m = WaMessage.safeParse(raw);
        if (!m.success) {
          ignored += 1;
          continue;
        }
        const msg = m.data;
        const userId = isBsuid(msg.from_user_id) ? msg.from_user_id : msg.from ? bsuidByWaId.get(msg.from) : undefined;
        if (!userId) {
          ignored += 1; // no BSUID: nothing to key it by (ADR-0018)
          continue;
        }
        if (!contacts.has(userId)) {
          const phone = phoneIdentity(pepper, msg.from);
          contacts.set(userId, { wa_user_id: userId, ...(phone ?? {}) });
        }
        // A number change (V82): the system message names the previous BSUID.
        const sys = (msg as { system?: { previous_user_id?: unknown; user_id?: unknown } }).system;
        if (msg.type === "system" && isBsuid(sys?.previous_user_id)) {
          const next = isBsuid(sys?.user_id) ? sys.user_id : userId;
          if (next !== sys.previous_user_id) batch.user_changes.push({ previous_user_id: sys.previous_user_id, wa_user_id: next });
        }
        let payload = redactObject(msg, pepper);
        if (Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES) payload = { type: msg.type, oversized: true };
        batch.messages.push({
          wa_message_id: msg.id,
          wa_user_id: userId,
          phone_number_id: value.metadata.phone_number_id,
          type: TYPE.test(msg.type) ? msg.type : "unknown",
          sent_at: new Date(Number(msg.timestamp) * 1000).toISOString(),
          payload,
        });
      }

      for (const raw of value.statuses ?? []) {
        const s = WaStatus.safeParse(raw);
        if (!s.success || !STATUSES.has(s.data.status)) {
          ignored += 1;
          continue;
        }
        const st = s.data;
        const code = st.errors?.[0]?.code;
        batch.statuses.push({
          wa_message_id: st.id,
          status: st.status,
          ...(slug(st.pricing?.category, SLUG) ? { category: slug(st.pricing?.category, SLUG) } : {}),
          ...(slug(st.pricing?.type, SLUG) ? { pricing_type: slug(st.pricing?.type, SLUG) } : {}),
          ...(code !== undefined && ERROR_CODE.test(String(code)) ? { error_code: String(code) } : {}),
        });
      }
    }
  }
  batch.contacts = [...contacts.values()];
  return { batch, ignored };
}

export function isEmpty(b: StoreBatch): boolean {
  return b.messages.length === 0 && b.statuses.length === 0 && b.user_changes.length === 0;
}
