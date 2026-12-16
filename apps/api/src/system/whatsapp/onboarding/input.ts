// B19 · An inbound WhatsApp message as the onboarding machine sees it (plan D4, D11).
// Pure: no clock, no env, no I/O. The message is untrusted (invariant 10): only a button id we
// issued, a text body, or the media type survive; everything else is `other`.

/** Button ids Kitabo issues during onboarding (D4). Nothing else counts as a tap. */
export const BUTTON = {
  agree: "ob:agree",
  decline: "ob:decline",
  mtn: "ob:w:mtn",
  airtel: "ob:w:airtel",
  both: "ob:w:both",
  bankYes: "ob:bank:yes",
  bankNo: "ob:bank:no",
} as const;
export type ButtonId = (typeof BUTTON)[keyof typeof BUTTON];
const BUTTON_IDS: ReadonlySet<string> = new Set(Object.values(BUTTON));

/** WhatsApp message types that carry a file (B20 reads them; B19 parks them). */
export const MEDIA_TYPES: ReadonlySet<string> = new Set(["image", "document", "audio", "video", "sticker"]);

/** Longest text body we look at; WhatsApp allows 4,096 (V83). */
export const TEXT_MAX = 4096;

export type Input =
  | { kind: "button"; id: ButtonId }
  | { kind: "text"; text: string }
  | { kind: "media"; type: string }
  | { kind: "other"; type: string };

/** The inbound row as `wa_inbound_get` returns it: `type` + the redacted Meta message. */
export interface InboundView {
  type: string;
  payload: unknown;
}

const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Turns a stored inbound message into an Input. An unknown button id is `other`, never a tap. */
export function toInput(msg: InboundView): Input {
  const p = obj(msg.payload);
  if (msg.type === "interactive") {
    const reply = obj(obj(p?.interactive)?.button_reply);
    const id = reply?.id;
    if (typeof id === "string" && BUTTON_IDS.has(id)) return { kind: "button", id: id as ButtonId };
    return { kind: "other", type: msg.type };
  }
  if (msg.type === "text") {
    const body = obj(p?.text)?.body;
    if (typeof body === "string" && body.length <= TEXT_MAX && body.trim().length > 0) return { kind: "text", text: body };
    return { kind: "other", type: msg.type };
  }
  if (MEDIA_TYPES.has(msg.type)) return { kind: "media", type: msg.type };
  return { kind: "other", type: msg.type };
}

/**
 * Text folded for matching typed answers (D4): Unicode-normalised, lower case, anything that is not a
 * letter or digit becomes a space, runs of spaces collapse. "No, thanks!" → "no thanks".
 */
export function fold(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Typed answers accepted in place of a tap (D4): the button title, its number, and a short word.
const TYPED: Record<ButtonId, readonly string[]> = {
  [BUTTON.agree]: ["i agree", "agree", "yes", "1"],
  [BUTTON.decline]: ["no thanks", "no thank you", "no", "2"],
  [BUTTON.mtn]: ["mtn momo", "mtn", "momo", "1"],
  [BUTTON.airtel]: ["airtel money", "airtel", "2"],
  [BUTTON.both]: ["both", "3"],
  [BUTTON.bankYes]: ["yes", "1"],
  [BUTTON.bankNo]: ["no", "2"],
};

/**
 * Which of `allowed` this input picks: a tap on one of them, or text that folds to one of their typed
 * answers. A tap on a button from another question is not a pick (D4: ids count only in their state).
 */
export function pick<T extends ButtonId>(input: Input, allowed: readonly T[]): T | null {
  if (input.kind === "button") return (allowed as readonly string[]).includes(input.id) ? (input.id as T) : null;
  if (input.kind !== "text") return null;
  const f = fold(input.text);
  for (const id of allowed) if (TYPED[id].includes(f)) return id;
  return null;
}

/** True when the text asks for help (any state re-sends its question). */
export function isHelp(input: Input): boolean {
  return input.kind === "text" && fold(input.text) === "help";
}

export const NAME_MAX = 80;

export type NameResult = { ok: true; name: string } | { ok: false; why: "empty" | "too_long" | "link" | "reserved" };

// Words that are answers to our own questions, not shop names: a second "I agree" typed after the
// tap must not become the business name.
const RESERVED = new Set(Object.values(TYPED).flat().concat(["help", "ok", "okay"]));

/**
 * D11: the business name is untrusted text. Control and format characters (including bidi controls
 * and zero-width ones) become spaces, whitespace collapses, 1–80 characters, no links, and not one
 * of our own answer words. Matches the checks in `wa_onboarding_name`.
 */
export function cleanName(text: string): NameResult {
  const name = text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (name.length === 0) return { ok: false, why: "empty" };
  if ([...name].length > NAME_MAX) return { ok: false, why: "too_long" };
  if (/(https?:\/\/|www\.)/i.test(name)) return { ok: false, why: "link" };
  if (RESERVED.has(fold(name))) return { ok: false, why: "reserved" };
  return { ok: true, name };
}
