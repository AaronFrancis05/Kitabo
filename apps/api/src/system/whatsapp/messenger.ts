// The Messenger adapter (ADR-0002): how a text reaches a person. MetaCloudMessenger calls the
// WhatsApp Cloud API (V83) addressed by BSUID (V82); MemoryMessenger records sends for tests and
// local runs. The VPS move or another provider swaps this, not the callers.
import type { Logger } from "../../log.ts";
import { isBsuid, phoneMask } from "./identity.ts";

export interface Messenger {
  /** Sends one free-form text to a BSUID. Resolves to Meta's message id (`wamid…`). */
  sendText(to: string, body: string): Promise<{ wa_message_id: string }>;
  /** Sends a text with 1–3 reply buttons (V90). Refuses, before any call, what checkButtons refuses. */
  sendButtons(to: string, body: string, buttons: readonly ReplyButton[]): Promise<{ wa_message_id: string }>;
  /** Sends an approved template (V204), the only kind of message allowed outside the 24-hour window (V85). Refuses what checkTemplate refuses. */
  sendTemplate(to: string, template: TemplateMessage): Promise<{ wa_message_id: string }>;
  /** Uploads one PDF and sends it by its media id (V228). Refuses what checkDocument refuses. */
  sendDocument(to: string, doc: DocumentMessage): Promise<{ wa_message_id: string }>;
}

/** One PDF with the words under it. */
export interface DocumentMessage {
  filename: string;
  caption: string;
  bytes: Uint8Array;
}

/** An approved template with its values. */
export interface TemplateMessage {
  name: string;
  /** Meta's language code, e.g. "en". */
  language: string;
  /** Every named body parameter, once (V210). */
  params: readonly { name: string; text: string }[];
}

/** One reply button (V90). `id` comes back in `interactive.button_reply.id` when tapped. */
export interface ReplyButton {
  id: string;
  title: string;
}

/** Meta's reply-button limits (V90). */
export const BUTTONS_MAX = 3;
export const BUTTON_ID_MAX = 256;
export const BUTTON_TITLE_MAX = 20;
export const BUTTON_BODY_MAX = 1024;

/** Characters as a person counts them (code points), so an emoji counts once. */
const chars = (s: string) => [...s].length;

/** Why these buttons break V90's limits, or null when they are fine. */
export function checkButtons(body: string, buttons: readonly ReplyButton[]): string | null {
  if (chars(body.trim()) < 1 || chars(body) > BUTTON_BODY_MAX) return "body length";
  if (buttons.length < 1 || buttons.length > BUTTONS_MAX) return "button count";
  for (const b of buttons) {
    if (b.id.length < 1 || b.id.length > BUTTON_ID_MAX) return "button id length";
    if (chars(b.title.trim()) < 1 || chars(b.title) > BUTTON_TITLE_MAX) return "button title length";
  }
  if (new Set(buttons.map((b) => b.id)).size !== buttons.length) return "duplicate button id";
  if (new Set(buttons.map((b) => b.title)).size !== buttons.length) return "duplicate button title";
  return null;
}

/** Control characters and line or paragraph separators: a template value is one plain line. */
export const NOT_ONE_LINE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** Why this template can't be sent, or null when it is fine. Names no value: values hold an owner's figures. */
export function checkTemplate(t: TemplateMessage): string | null {
  if (!/^[a-z0-9_]{1,512}$/.test(t.name)) return "template name";
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(t.language)) return "template language";
  for (const p of t.params) {
    if (!/^[a-z_]{1,64}$/.test(p.name)) return "parameter name";
    if (p.text.trim() === "" || chars(p.text) > BUTTON_BODY_MAX) return "parameter length";
    if (NOT_ONE_LINE.test(p.text)) return "parameter line break";
  }
  if (new Set(t.params.map((p) => p.name)).size !== t.params.length) return "duplicate parameter";
  return null;
}

/** Our own limit for a document we send; Meta takes 100 MB (V228). */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
/** Meta's limit for a caption (V228). */
export const CAPTION_MAX = 1024;

/** Why this document can't be sent, or null when it is fine. */
export function checkDocument(d: DocumentMessage): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}\.pdf$/.test(d.filename)) return "document name";
  if (d.caption.trim() === "" || chars(d.caption) > CAPTION_MAX) return "caption length";
  if (d.bytes.length > DOCUMENT_MAX_BYTES) return "document size";
  if (Buffer.from(d.bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") return "document type";
  return null;
}

/** Longest Meta error detail we keep (B19 D2). */
export const DETAILS_MAX = 300;

/**
 * Cleans Meta's error text for logs (B19 D2, invariant 12): control characters become spaces,
 * every run of 7+ digits (a phone, an id) becomes `[digits]`, then it is cut to DETAILS_MAX.
 * Masking runs before the cut, so a cut can't leave part of a number unmasked.
 */
export function cleanDetails(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[0-9]{7,}/g, "[digits]")
    .trim()
    .slice(0, DETAILS_MAX);
  return s.length > 0 ? s : null;
}

export class MessengerError extends Error {
  /** HTTP status, or 0 for a network failure or timeout. */
  readonly status: number;
  /** Meta's error code when it sent one, e.g. 131047 (re-engagement). */
  readonly metaCode: string | null;
  /** Meta's `error_data.details`, else its `message`, cleaned by cleanDetails (B19 D2). */
  readonly details: string | null;
  constructor(status: number, metaCode: string | null, details: string | null = null) {
    // The message carries code and details, so a dead-lettered job keeps them (drain.ts detailOf).
    super(`messenger: send failed (${status}${metaCode === null ? "" : `, ${metaCode}`})${details === null ? "" : `: ${details}`}`);
    this.name = "MessengerError";
    this.status = status;
    this.metaCode = metaCode;
    this.details = details;
  }
}

/** The only host we send to: fixed here, never taken from config or a payload. */
export const GRAPH_BASE = "https://graph.facebook.com";
/** Meta's own limit for a text body (V83); our product rule (600) is checked by sendText. */
export const META_TEXT_MAX = 4096;

export interface MetaCloudMessengerOptions {
  accessToken: string;
  phoneNumberId: string;
  graphVersion: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /**
   * B19 D1, dev only: BSUID → E.164 from WA_DEV_RECIPIENTS, which loadEnv and loadWhatsAppEnv
   * refuse in production. When Meta answers 131030 to a listed BSUID, the send is retried once
   * with `to: <phone>`. Removed once Q40 is answered.
   */
  devRecipients?: ReadonlyMap<string, string>;
  log?: Logger;
}

/** Meta's answer to a BSUID send from the test number (V89, Q40): the only code the dev fallback acts on. */
export const DEV_FALLBACK_CODE = "131030";

/** One outgoing message, without its addressing (`recipient` or `to`). */
type Message =
  | { type: "text"; text: { preview_url: false; body: string } }
  | {
      type: "interactive";
      interactive: {
        type: "button";
        body: { text: string };
        action: { buttons: { type: "reply"; reply: ReplyButton }[] };
      };
    }
  | {
      type: "template";
      template: {
        name: string;
        language: { code: string };
        components: { type: "body"; parameters: { type: "text"; parameter_name: string; text: string }[] }[];
      };
    }
  | { type: "document"; document: { id: string; caption: string; filename: string } };

export class MetaCloudMessenger implements Messenger {
  readonly #o: Required<Omit<MetaCloudMessengerOptions, "log">> & { log: Logger | null };
  constructor(o: MetaCloudMessengerOptions) {
    if (!/^[0-9]{1,32}$/.test(o.phoneNumberId)) throw new Error("messenger: bad phone number id");
    if (!/^v[0-9]{1,3}\.[0-9]$/.test(o.graphVersion)) throw new Error("messenger: bad graph version");
    this.#o = { fetch: globalThis.fetch.bind(globalThis), timeoutMs: 10_000, devRecipients: new Map(), ...o, log: o.log ?? null };
  }

  async sendText(to: string, body: string): Promise<{ wa_message_id: string }> {
    if (!isBsuid(to)) throw new Error("messenger: recipient must be a BSUID");
    if (body.length < 1 || body.length > META_TEXT_MAX) throw new Error("messenger: body length");
    return this.#send(to, { type: "text", text: { preview_url: false, body } });
  }

  async sendButtons(to: string, body: string, buttons: readonly ReplyButton[]): Promise<{ wa_message_id: string }> {
    if (!isBsuid(to)) throw new Error("messenger: recipient must be a BSUID");
    const bad = checkButtons(body, buttons);
    if (bad !== null) throw new Error(`messenger: ${bad}`);
    return this.#send(to, {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: body },
        // Copied field by field, so nothing else a caller put on a button reaches Meta.
        action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })) },
      },
    });
  }

  async sendTemplate(to: string, t: TemplateMessage): Promise<{ wa_message_id: string }> {
    if (!isBsuid(to)) throw new Error("messenger: recipient must be a BSUID");
    const bad = checkTemplate(t);
    if (bad !== null) throw new Error(`messenger: ${bad}`);
    return this.#send(to, {
      type: "template",
      template: {
        name: t.name,
        language: { code: t.language },
        components: [{ type: "body", parameters: t.params.map((p) => ({ type: "text", parameter_name: p.name, text: p.text })) }],
      },
    });
  }

  async sendDocument(to: string, d: DocumentMessage): Promise<{ wa_message_id: string }> {
    if (!isBsuid(to)) throw new Error("messenger: recipient must be a BSUID");
    const bad = checkDocument(d);
    if (bad !== null) throw new Error(`messenger: ${bad}`);
    const form = new FormData();
    form.set("messaging_product", "whatsapp");
    form.set("file", new Blob([new Uint8Array(d.bytes)], { type: "application/pdf" }), d.filename);
    const { json, status } = await this.#call("media", form);
    const id = (json as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || id.length < 1 || id.length > 256) throw new MessengerError(status, "no_id");
    return this.#send(to, { type: "document", document: { id, caption: d.caption, filename: d.filename } });
  }

  /** Sends by BSUID; on 131030 to a dev-listed BSUID, retries once by phone (D1). */
  async #send(to: string, message: Message): Promise<{ wa_message_id: string }> {
    try {
      return await this.#post({ recipient_type: "individual", recipient: to, ...message });
    } catch (err) {
      const phone = this.#devPhone(to, err);
      if (phone === null) throw err;
      // The mask only: the phone never reaches a log (invariant 12). `details` is already cleaned
      // (cleanDetails) and is kept because Vercel runtime logs can't be read after the fact (V87).
      const details = (err as MessengerError).details;
      this.#o.log?.warn("wa_dev_fallback", { to_masked: phoneMask(phone), meta_code: DEV_FALLBACK_CODE, details, dev_fallback: true });
      return this.#post({ recipient_type: "individual", to: phone, ...message });
    }
  }

  /** The dev phone for this failed send, or null when the fallback doesn't apply. */
  #devPhone(to: string, err: unknown): string | null {
    if (!(err instanceof MessengerError) || err.metaCode !== DEV_FALLBACK_CODE) return null;
    return this.#o.devRecipients.get(to) ?? null;
  }

  async #post(payload: Record<string, unknown>): Promise<{ wa_message_id: string }> {
    const { json, status } = await this.#call("messages", JSON.stringify({ messaging_product: "whatsapp", ...payload }));
    const id = (json as { messages?: { id?: unknown }[] } | null)?.messages?.[0]?.id;
    if (typeof id !== "string" || id.length < 1 || id.length > 256) throw new MessengerError(status, "no_id");
    return { wa_message_id: id };
  }

  /** One POST under our own number: a JSON string, or a form whose content type fetch sets itself. */
  async #call(path: "messages" | "media", body: string | FormData): Promise<{ json: unknown; status: number }> {
    const url = `${GRAPH_BASE}/${this.#o.graphVersion}/${this.#o.phoneNumberId}/${path}`;
    let res: Response;
    try {
      res = await this.#o.fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.#o.accessToken}`, ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}) },
        body,
        signal: AbortSignal.timeout(this.#o.timeoutMs),
        redirect: "error",
      });
    } catch {
      throw new MessengerError(0, null);
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // fall through: a non-JSON answer is an error below
    }
    if (!res.ok) {
      type GraphError = { code?: unknown; message?: unknown; error_data?: { details?: unknown } };
      const e = (json as { error?: GraphError } | null)?.error;
      const code = e?.code;
      throw new MessengerError(
        res.status,
        code === undefined || code === null ? null : String(code).slice(0, 32),
        cleanDetails(e?.error_data?.details) ?? cleanDetails(e?.message),
      );
    }
    return { json, status: res.status };
  }
}

/** Records sends in memory. For tests and local runs without Meta keys. */
export class MemoryMessenger implements Messenger {
  readonly sent: { to: string; body: string; wa_message_id: string; buttons?: ReplyButton[]; template?: TemplateMessage; document?: { filename: string; bytes: Uint8Array } }[] = [];
  readonly #prefix: string;
  /** `prefix` keeps wamids unique across instances when they share one outbound log (DB tests). */
  constructor(prefix = "wamid.memory") {
    this.#prefix = prefix;
  }
  async sendText(to: string, body: string) {
    const wa_message_id = `${this.#prefix}.${this.sent.length + 1}`;
    this.sent.push({ to, body, wa_message_id });
    return { wa_message_id };
  }
  /** Applies the same checks as MetaCloudMessenger, so a test can't pass with buttons Meta refuses. */
  async sendButtons(to: string, body: string, buttons: readonly ReplyButton[]) {
    if (!isBsuid(to)) throw new Error("messenger: recipient must be a BSUID");
    const bad = checkButtons(body, buttons);
    if (bad !== null) throw new Error(`messenger: ${bad}`);
    const wa_message_id = `${this.#prefix}.${this.sent.length + 1}`;
    this.sent.push({ to, body, wa_message_id, buttons: buttons.map((b) => ({ id: b.id, title: b.title })) });
    return { wa_message_id };
  }
  /** `body` stays empty: the words live in the template at Meta. */
  async sendTemplate(to: string, t: TemplateMessage) {
    if (!isBsuid(to)) throw new Error("messenger: recipient must be a BSUID");
    const bad = checkTemplate(t);
    if (bad !== null) throw new Error(`messenger: ${bad}`);
    const wa_message_id = `${this.#prefix}.${this.sent.length + 1}`;
    this.sent.push({ to, body: "", wa_message_id, template: { name: t.name, language: t.language, params: t.params.map((p) => ({ name: p.name, text: p.text })) } });
    return { wa_message_id };
  }
  /** `body` is the caption. */
  async sendDocument(to: string, d: DocumentMessage) {
    if (!isBsuid(to)) throw new Error("messenger: recipient must be a BSUID");
    const bad = checkDocument(d);
    if (bad !== null) throw new Error(`messenger: ${bad}`);
    const wa_message_id = `${this.#prefix}.${this.sent.length + 1}`;
    this.sent.push({ to, body: d.caption, wa_message_id, document: { filename: d.filename, bytes: d.bytes.slice() } });
    return { wa_message_id };
  }
}
