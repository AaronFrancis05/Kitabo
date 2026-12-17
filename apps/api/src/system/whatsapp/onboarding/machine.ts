// B19 · The onboarding state machine (flows §8, plan D4, D7, D9, D11). Pure: (row, input) → the
// step to apply and the replies to send. It is the only place that decides a state change
// (invariant 9); the definer function named by the step applies it compare-and-set, and returns
// `ok`, `replay` (this message already applied it: send the same replies again, from replayView),
// `stale` (the state moved on: send nothing) or, for agree, `phone_taken` (send phoneTakenReplies).
import type { ReplyButton } from "../messenger.ts";
import { BUTTON, cleanName, type Input, isHelp, pick } from "./input.ts";
import { type CopyContext, type Locale, strings, type Wallets } from "./strings.ts";

export const STATES = [
  "new_number",
  "consent_pending",
  "declined",
  "business_name",
  "wallets",
  "wallets_bank",
  "first_upload",
  "active",
] as const;
export type State = (typeof STATES)[number];

/** Every state change B19 may make (flows §8; `wallets_bank` is the bank sub-step of "wallets chosen"). */
export const EDGES: readonly (readonly [State, State])[] = [
  ["new_number", "consent_pending"],
  ["consent_pending", "declined"],
  ["consent_pending", "business_name"],
  ["business_name", "wallets"],
  ["wallets", "wallets_bank"],
  ["wallets_bank", "first_upload"],
];

/** The onboarding row as `wa_onboarding_*` returns it (the fields the machine reads). */
export interface RowView {
  state: State;
  /** Re-asks of the current question so far (0–3); for replays see replayView. */
  asks: number;
  has_phone: boolean;
  wallets_pending: Wallets | null;
}

/** The step to apply: each kind names one definer function (store.ts, step 8). */
export type Step =
  | { kind: "greet" }
  | { kind: "decline" }
  | { kind: "agree" }
  | { kind: "name"; name: string }
  | { kind: "wallets"; choice: Wallets }
  | { kind: "bank"; bank: boolean }
  /** The same question again: state stays, `asks` counts up (`wa_onboarding_reask`). */
  | { kind: "reask"; expected: State }
  /** Nothing to apply (declined, first_upload, active). */
  | { kind: "none" };

export type Reply = { kind: "text"; body: string } | { kind: "buttons"; body: string; buttons: readonly ReplyButton[] };

export interface Decision {
  step: Step;
  /** Sent in order with keys `ob:<wamid>:<n>` (D10). */
  replies: Reply[];
  /** What the inbound row becomes: media before setup ends, and anything in first_upload/active, wait for B20. */
  inbound: "processed" | "parked";
}

/** The state a step leads to from `from`, or null when it applies nothing. */
export function target(from: State, step: Step): State | null {
  switch (step.kind) {
    case "greet":
      return "consent_pending";
    case "decline":
      return "declined";
    case "agree":
      return "business_name";
    case "name":
      return "wallets";
    case "wallets":
      return "wallets_bank";
    case "bank":
      return "first_upload";
    case "reask":
      return from;
    case "none":
      return null;
  }
}

/** Re-asks before the short "reply HELP" note replaces the question (D4: no loop). */
export const FULL_REASKS = 2;

/**
 * The view a replayed message was first decided from. Only a re-ask leaves the state as it was
 * (`prev_state = state`), and it added one to `asks` (capped at 3, which FULL_REASKS ≤ 2 tolerates);
 * the replies of a move never depend on `asks`.
 */
export function replayView(row: RowView & { prev_state: State | null }): RowView {
  const prev = row.prev_state ?? row.state;
  return { ...row, state: prev, asks: prev === row.state ? Math.max(row.asks - 1, 0) : 0 };
}

const text = (body: string): Reply => ({ kind: "text", body });
const buttons = (body: string, b: readonly ReplyButton[]): Reply => ({ kind: "buttons", body, buttons: b });
const join = (prefix: string | null, body: string) => (prefix ? `${prefix}\n\n${body}` : body);

/** Decides what one inbound message does to one onboarding row. */
export function decide(row: RowView, input: Input, ctx: CopyContext, locale: Locale = "en"): Decision {
  const s = strings(locale);
  const media = input.kind === "media";
  const inbound = media ? "parked" : "processed";

  // The question each asking state puts, with an optional prefix line.
  const question = (state: State, prefix: string | null): Reply => {
    switch (state) {
      case "consent_pending":
        return buttons(join(prefix, s.consentBody(ctx)), s.consentButtons);
      case "business_name":
        return text(join(prefix, s.askName));
      case "wallets":
        return buttons(join(prefix, s.walletsAgainBody), s.walletsButtons);
      case "wallets_bank":
        return buttons(join(prefix, s.bankBody), s.bankButtons);
      default:
        throw new Error(`no question in state ${state}`);
    }
  };
  // D4: HELP always gets the full question; other misses get it twice, then the short note.
  const reask = (state: State, prefix: string): Decision => {
    let reply: Reply;
    if (isHelp(input)) reply = question(state, null);
    else if (row.asks >= FULL_REASKS) reply = text(state === "business_name" ? s.typeName : s.useButtons);
    else reply = question(state, prefix);
    return { step: { kind: "reask", expected: state }, replies: [reply], inbound };
  };
  // D7: no phone, no account. Said once; later messages get silence, not a loop.
  const needsPhone = (): Decision => ({
    step: { kind: "reask", expected: row.state },
    replies: row.asks === 0 ? [text(s.needsPhone)] : [],
    inbound,
  });

  switch (row.state) {
    case "new_number":
      if (!row.has_phone) return needsPhone();
      return { step: { kind: "greet" }, replies: [question("consent_pending", media ? s.fileHeldConsent : null)], inbound };

    case "consent_pending": {
      if (!row.has_phone) return needsPhone();
      const p = pick(input, [BUTTON.agree, BUTTON.decline]);
      if (p === BUTTON.agree) return { step: { kind: "agree" }, replies: [text(s.agreed)], inbound };
      if (p === BUTTON.decline) return { step: { kind: "decline" }, replies: [text(s.declined)], inbound };
      return reask("consent_pending", media ? s.fileHeldConsent : s.sorry);
    }

    case "business_name": {
      if (input.kind !== "text" || isHelp(input)) return reask("business_name", media ? s.fileHeld : s.sorry);
      const n = cleanName(input.text);
      if (!n.ok) return reask("business_name", s.badName(n.why));
      return {
        step: { kind: "name", name: n.name },
        replies: [buttons(s.walletsBody(n.name), s.walletsButtons)],
        inbound,
      };
    }

    case "wallets": {
      const p = pick(input, [BUTTON.mtn, BUTTON.airtel, BUTTON.both]);
      if (p === null) return reask("wallets", media ? s.fileHeld : s.sorry);
      const choice: Wallets = p === BUTTON.mtn ? "mtn" : p === BUTTON.airtel ? "airtel" : "both";
      return { step: { kind: "wallets", choice }, replies: [question("wallets_bank", null)], inbound };
    }

    case "wallets_bank": {
      const p = pick(input, [BUTTON.bankYes, BUTTON.bankNo]);
      if (p === null) return reask("wallets_bank", media ? s.fileHeld : s.sorry);
      const bank = p === BUTTON.bankYes;
      return { step: { kind: "bank", bank }, replies: [text(s.ready(row.wallets_pending, bank))], inbound };
    }

    // Flows §8: a decline ends onboarding; the SEC-03 sweep drops what a decliner sends later.
    case "declined":
      return { step: { kind: "none" }, replies: [], inbound: "processed" };

    // The handler routes these to B20's upload path before the machine (D10); without it they are held.
    case "first_upload":
    case "active":
      return { step: { kind: "none" }, replies: [], inbound: "parked" };
  }
}

/** Replies when `wa_onboarding_agree` answers `phone_taken` (nothing was written). */
export function phoneTakenReplies(locale: Locale = "en"): Reply[] {
  return [text(strings(locale).phoneTaken)];
}
