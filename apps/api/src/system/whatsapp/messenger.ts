// The Messenger adapter (ADR-0002): how a text reaches a person. MetaCloudMessenger calls the
// WhatsApp Cloud API (V83) addressed by BSUID (V82); MemoryMessenger records sends for tests and
// local runs. The VPS move or another provider swaps this, not the callers.
import { isBsuid } from "./identity.ts";

export interface Messenger {
  /** Sends one free-form text to a BSUID. Resolves to Meta's message id (`wamid…`). */
  sendText(to: string, body: string): Promise<{ wa_message_id: string }>;
}

export class MessengerError extends Error {
  /** HTTP status, or 0 for a network failure or timeout. */
  readonly status: number;
  /** Meta's error code when it sent one, e.g. 131047 (re-engagement). */
  readonly metaCode: string | null;
  constructor(status: number, metaCode: string | null) {
    super(`messenger: send failed (${status})`);
    this.name = "MessengerError";
    this.status = status;
    this.metaCode = metaCode;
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
}

export class MetaCloudMessenger implements Messenger {
  readonly #o: Required<MetaCloudMessengerOptions>;
  constructor(o: MetaCloudMessengerOptions) {
    if (!/^[0-9]{1,32}$/.test(o.phoneNumberId)) throw new Error("messenger: bad phone number id");
    if (!/^v[0-9]{1,3}\.[0-9]$/.test(o.graphVersion)) throw new Error("messenger: bad graph version");
    this.#o = { fetch: globalThis.fetch.bind(globalThis), timeoutMs: 10_000, ...o };
  }

  async sendText(to: string, body: string): Promise<{ wa_message_id: string }> {
    if (!isBsuid(to)) throw new Error("messenger: recipient must be a BSUID");
    if (body.length < 1 || body.length > META_TEXT_MAX) throw new Error("messenger: body length");
    const url = `${GRAPH_BASE}/${this.#o.graphVersion}/${this.#o.phoneNumberId}/messages`;
    let res: Response;
    try {
      res = await this.#o.fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.#o.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          recipient: to,
          type: "text",
          text: { preview_url: false, body },
        }),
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
      const code = (json as { error?: { code?: unknown } } | null)?.error?.code;
      throw new MessengerError(res.status, code === undefined || code === null ? null : String(code).slice(0, 32));
    }
    const id = (json as { messages?: { id?: unknown }[] } | null)?.messages?.[0]?.id;
    if (typeof id !== "string" || id.length < 1 || id.length > 256) throw new MessengerError(res.status, "no_id");
    return { wa_message_id: id };
  }
}

/** Records sends in memory. For tests and local runs without Meta keys. */
export class MemoryMessenger implements Messenger {
  readonly sent: { to: string; body: string; wa_message_id: string }[] = [];
  async sendText(to: string, body: string) {
    const wa_message_id = `wamid.memory.${this.sent.length + 1}`;
    this.sent.push({ to, body, wa_message_id });
    return { wa_message_id };
  }
}
