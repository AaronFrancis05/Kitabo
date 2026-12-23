// B24 · What an owner can answer to the Monday summary (plan B24 flow 4): STOP and START, typed, and the
// "Answer now" button. Read before anything else in the upload path, so STOP always works (SEC-48). Only a
// whole message counts, so "stop selling sodas" stays a book line. The shop comes from the sender's own link
// in SQL, and only its owner counts (SEC-26): from a staff number these words stay ordinary messages.
import type { Logger } from "../../log.ts";
import { sendNextQuestion, type ReviewDeps } from "../books/review-loop.ts";
import { fold } from "../whatsapp/onboarding/input.ts";
import type { InboundRow } from "../whatsapp/onboarding/store.ts";
import { sendText, type SendDeps } from "../whatsapp/send.ts";
import type { WeeklyStore } from "./store.ts";

export const WEEKLY_COPY = {
  stopped: "Done. I won't send the Monday summary any more. Reply START to get it again.",
  started: "Your Monday summary is back on.",
  open: "I've already asked you a question above. Please answer that one first.",
  none: "I have no question for you right now. If I told you a statement didn't add up, please send that PDF again.",
} as const;

const STOP: ReadonlySet<string> = new Set(["stop", "stop summary"]);
const START: ReadonlySet<string> = new Set(["start", "start summary"]);
/** The template's button (whatsapp-templates.json), folded. */
const ANSWER_NOW = "answer now";

export interface WeeklyReplyDeps {
  store: Pick<WeeklyStore, "set">;
  review: ReviewDeps;
  send: SendDeps<"sendText">;
}

export type WeeklyReplyOutcome = keyof typeof WEEKLY_COPY | "asked";

export const weeklyReplyKey = (inboundId: string) => `wkr:${inboundId}`;

const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function weeklyWord(msg: Pick<InboundRow, "type" | "payload">): "stop" | "start" | "answer" | null {
  const p = obj(msg.payload);
  if (msg.type === "button") {
    // A tap on a template's button: `button.text` is its label (V205).
    const label = obj(p?.button)?.text;
    return typeof label === "string" && fold(label) === ANSWER_NOW ? "answer" : null;
  }
  if (msg.type !== "text") return null;
  const body = obj(p?.text)?.body;
  if (typeof body !== "string" || body.length > 40) return null;
  const word = fold(body);
  return STOP.has(word) ? "stop" : START.has(word) ? "start" : null;
}

/** The reply, applied, or null when this message is none of these (then the upload path runs as before). */
export async function answerWeekly(deps: WeeklyReplyDeps, msg: InboundRow, businessId: string, log: Logger): Promise<WeeklyReplyOutcome | null> {
  const word = weeklyWord(msg);
  if (word === null) return null;
  let outcome: WeeklyReplyOutcome;
  if (word === "answer") {
    await deps.review.store.plan(businessId, msg.wa_user_id);
    const next = await sendNextQuestion(deps.review, msg.wa_user_id, log);
    outcome = next === "none" ? "none" : next === "already_sent" ? "open" : "asked";
  } else {
    if ((await deps.store.set(msg.wa_user_id, msg.id, word === "start")) === "not_owner") return null;
    outcome = word === "start" ? "started" : "stopped";
  }
  if (outcome !== "asked") {
    const out = await sendText(deps.send, msg.wa_user_id, WEEKLY_COPY[outcome], weeklyReplyKey(msg.id));
    if (out.result === "outside_window") log.warn("weekly_reply_outside_window", { inbound_id: msg.id });
  }
  log.info("weekly_reply", { inbound_id: msg.id, result: outcome });
  return outcome;
}
