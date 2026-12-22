// B22 · Owner-facing copy and reply keys for voice notes (plan "Owner-facing copy"). Pure, apart from
// the sends in sendVoiceLanguageAsk / sendVoiceNoAmount, which use fixed keys so a rerun never sends twice
// (invariant 8). What was heard reaches the owner only as plan.ts cleans an excerpt: phones masked, ≤ 200 (invariant 12).
import type { VoiceLanguage } from "@kitabo/ai";
import type { ReplyButton } from "../whatsapp/messenger.ts";
import { fold } from "../whatsapp/onboarding/input.ts";
import { MAX_REPLY_CHARS, sendButtons, sendText, type SendDeps, type SendResult } from "../whatsapp/send.ts";

export const VOICE_LANGUAGE_ASK =
  "Which language do you speak in your voice notes? I'll remember it. To change it later, type: voice luganda, or voice english.";

/** The button ids the answer path reads (step 9). Fixed strings, never carrying a business or a source. */
export const VOICE_LANGUAGE_BUTTONS: readonly ReplyButton[] = [
  { id: "vl:lug", title: "Luganda" },
  { id: "vl:eng", title: "English" },
];

const LANGUAGE_NAME: Record<VoiceLanguage, string> = { lug: "Luganda", eng: "English" };

/**
 * Step 9: the reply when the answer reopened no note (a change of mind, or "voice english" typed with no
 * note waiting). When notes were reopened, the summary of what was heard is the reply.
 */
export const voiceLanguageSavedText = (language: VoiceLanguage) =>
  `Got it. I'll listen for ${LANGUAGE_NAME[language]} in your voice notes.`;
export const voiceLanguageSavedKey = (inboundId: string) => `vls:${inboundId}`;

const TAP: Record<string, VoiceLanguage> = { "vl:lug": "lug", "vl:eng": "eng" };
/** "voice luganda" / "voice english" change it at any time (plan flow step 3). */
const ALWAYS: Record<string, VoiceLanguage> = { "voice luganda": "lug", "voice english": "eng" };
/** The bare word counts only while no language is saved, i.e. while the question is the open one. */
const BARE: Record<string, VoiceLanguage> = { luganda: "lug", english: "eng" };

/**
 * The language a message answers with. `tap` and `always` need no lookup; `bare` holds only when the
 * contact has no saved language (the caller checks). Anything else: null, and the upload path goes on.
 */
export function voiceLanguageAnswer(
  msg: { type: string; payload: unknown },
): { language: VoiceLanguage; needsUnset: boolean } | null {
  const p = msg.payload !== null && typeof msg.payload === "object" ? (msg.payload as Record<string, unknown>) : null;
  if (msg.type === "interactive") {
    const reply = (p?.interactive as { button_reply?: { id?: unknown } } | undefined)?.button_reply;
    const id = reply?.id;
    const lang = typeof id === "string" ? TAP[id] : undefined;
    return lang ? { language: lang, needsUnset: false } : null;
  }
  if (msg.type === "text") {
    const body = (p?.text as { body?: unknown } | undefined)?.body;
    if (typeof body !== "string" || body.length > 40) return null;
    const f = fold(body);
    if (ALWAYS[f]) return { language: ALWAYS[f], needsUnset: false };
    if (BARE[f]) return { language: BARE[f], needsUnset: true };
  }
  return null;
}

/** D1: a burst of notes asks once a day. `day` is the Kampala business date. */
export const voiceLanguageKey = (waUserId: string, day: string) => `vl:${waUserId}:${day}`;

/** D2: one "type the amount" message per note. */
export const voiceNoAmountKey = (sourceId: string) => `vn:${sourceId}`;

/** At most this many heard parts are quoted, so the message stays under the reply limit. */
const MAX_HEARD = 2;

/**
 * D2: what was heard, and a request to type the amount. `booked`: other payments in the same note went
 * in the books. Each heard part is already cleaned and clipped to 200 by plan.ts.
 */
export function voiceNoAmountText(heard: readonly string[], booked: boolean): string {
  const parts = heard.filter((h) => h.trim() !== "").slice(0, MAX_HEARD);
  const heardText = parts.join(" … ");
  const ask = "Please type it with numbers, like: paid sugar 45,000.";
  const text = booked
    ? `I added the rest, but I couldn't get the amount${heardText ? ` in: “${heardText}”.` : "."} ${ask}`
    : `${heardText ? `I heard: “${heardText}”. ` : ""}I couldn't get the amount. ${ask}`;
  if ([...text].length > MAX_REPLY_CHARS) throw new Error("voiceNoAmountText: over the reply limit");
  return text;
}

export function sendVoiceLanguageAsk(send: SendDeps<"sendButtons">, waUserId: string, day: string): Promise<SendResult> {
  return sendButtons(send, waUserId, VOICE_LANGUAGE_ASK, VOICE_LANGUAGE_BUTTONS, voiceLanguageKey(waUserId, day));
}

export function sendVoiceNoAmount(
  send: SendDeps<"sendText">, waUserId: string, sourceId: string, heard: readonly string[], booked: boolean,
): Promise<SendResult> {
  return sendText(send, waUserId, voiceNoAmountText(heard, booked), voiceNoAmountKey(sourceId));
}

export type { VoiceLanguage };
