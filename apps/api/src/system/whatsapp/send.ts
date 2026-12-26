// sendText / sendButtons / sendDocument (D8): window check + idempotency row → Graph → record the wamid.
// The same idempotency key never reaches Graph twice once a wamid is recorded (invariant 8).
// Outside the 24-hour window no free-form message goes out (V85); B24 adds templates.
import { checkButtons, type Messenger, type ReplyButton } from "./messenger.ts";
import type { WaStore } from "./store.ts";

/** WhatsApp replies stay under 600 characters (CLAUDE.md product rule). */
export const MAX_REPLY_CHARS = 600;

export type SendResult =
  | { result: "sent"; wa_message_id: string }
  | { result: "already_sent"; wa_message_id: string }
  | { result: "outside_window" };

export class SendRefused extends Error {
  readonly reason: "empty" | "too_long" | "bad_buttons";
  constructor(reason: "empty" | "too_long" | "bad_buttons") {
    super(`send refused: ${reason}`);
    this.name = "SendRefused";
    this.reason = reason;
  }
}

export interface SendDeps<M extends keyof Messenger = keyof Messenger> {
  store: Pick<WaStore, "outboundBegin" | "outboundFinish">;
  messenger: Pick<Messenger, M>;
}

/** The product rule, checked before anything is written or sent. */
function checkBody(body: string): void {
  if (body.trim().length === 0) throw new SendRefused("empty");
  if ([...body].length > MAX_REPLY_CHARS) throw new SendRefused("too_long");
}

async function deliver(
  store: SendDeps["store"],
  to: string,
  body: string,
  idempotencyKey: string,
  send: () => Promise<{ wa_message_id: string }>,
): Promise<SendResult> {
  const begin = await store.outboundBegin(idempotencyKey, to, body.length);
  if (begin.action === "outside_window") return { result: "outside_window" };
  if (begin.action === "already_sent") return { result: "already_sent", wa_message_id: begin.wa_message_id };
  // A failure here leaves the row pending; the job retries with the same key (D8).
  const { wa_message_id } = await send();
  await store.outboundFinish(idempotencyKey, wa_message_id);
  return { result: "sent", wa_message_id };
}

export async function sendText(deps: SendDeps<"sendText">, to: string, body: string, idempotencyKey: string): Promise<SendResult> {
  checkBody(body);
  return deliver(deps.store, to, body, idempotencyKey, () => deps.messenger.sendText(to, body));
}

/** A text with 1–3 reply buttons (B19 D4, V90); the same guarantees as sendText. */
export async function sendButtons(
  deps: SendDeps<"sendButtons">,
  to: string,
  body: string,
  buttons: readonly ReplyButton[],
  idempotencyKey: string,
): Promise<SendResult> {
  checkBody(body);
  // V90's limits, before an outbound row exists, so a bad button never leaves a pending row.
  if (checkButtons(body, buttons) !== null) throw new SendRefused("bad_buttons");
  return deliver(deps.store, to, body, idempotencyKey, () => deps.messenger.sendButtons(to, body, buttons));
}

/** A PDF with a caption (B25, V228); the same guarantees as sendText. The file is read only when it is really sent. */
export async function sendDocument(
  deps: SendDeps<"sendDocument">,
  to: string,
  doc: { filename: string; caption: string; load: () => Promise<Uint8Array> },
  idempotencyKey: string,
): Promise<SendResult> {
  checkBody(doc.caption);
  return deliver(deps.store, to, doc.caption, idempotencyKey, async () =>
    deps.messenger.sendDocument(to, { filename: doc.filename, caption: doc.caption, bytes: await doc.load() }));
}
