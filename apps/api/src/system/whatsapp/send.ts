// sendText (D8): window check + idempotency row → Graph → record the wamid.
// The same idempotency key never reaches Graph twice once a wamid is recorded (invariant 8).
// Outside the 24-hour window no free-form text goes out (V85); B24 adds templates.
import type { Messenger } from "./messenger.ts";
import type { WaStore } from "./store.ts";

/** WhatsApp replies stay under 600 characters (CLAUDE.md product rule). */
export const MAX_REPLY_CHARS = 600;

export type SendResult =
  | { result: "sent"; wa_message_id: string }
  | { result: "already_sent"; wa_message_id: string }
  | { result: "outside_window" };

export class SendRefused extends Error {
  readonly reason: "empty" | "too_long";
  constructor(reason: "empty" | "too_long") {
    super(`sendText refused: ${reason}`);
    this.name = "SendRefused";
    this.reason = reason;
  }
}

export interface SendDeps {
  store: Pick<WaStore, "outboundBegin" | "outboundFinish">;
  messenger: Messenger;
}

export async function sendText(deps: SendDeps, to: string, body: string, idempotencyKey: string): Promise<SendResult> {
  if (body.trim().length === 0) throw new SendRefused("empty");
  if ([...body].length > MAX_REPLY_CHARS) throw new SendRefused("too_long");
  const begin = await deps.store.outboundBegin(idempotencyKey, to, body.length);
  if (begin.action === "outside_window") return { result: "outside_window" };
  if (begin.action === "already_sent") return { result: "already_sent", wa_message_id: begin.wa_message_id };
  // A failure here leaves the row pending; the job retries with the same key (D8).
  const { wa_message_id } = await deps.messenger.sendText(to, body);
  await deps.store.outboundFinish(idempotencyKey, wa_message_id);
  return { result: "sent", wa_message_id };
}
