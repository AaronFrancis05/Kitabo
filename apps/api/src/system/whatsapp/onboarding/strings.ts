// B19 · What Kitabo says during onboarding. One module keyed by locale; only `en` is written now
// (plan: Luganda needs a speaker's review). Every reply stays under 600 characters (CLAUDE.md product
// rule) and every button title within 20 (V90); strings.test.ts checks both with long URLs.
import type { ReplyButton } from "../messenger.ts";
import { BUTTON } from "./input.ts";
import type { NameResult } from "./input.ts";

export type Locale = "en";

/** Settings the copy needs; they come from env through the handler, never read here. */
export interface CopyContext {
  termsUrl: string;
  privacyUrl: string;
}

export type Wallets = "mtn" | "airtel" | "both";

export interface Strings {
  consentBody(c: CopyContext): string;
  consentButtons: readonly ReplyButton[];
  /** D7: a username-only sender (no phone). */
  needsPhone: string;
  declined: string;
  /** After "I agree": thanks + the business-name question. */
  agreed: string;
  /** Another Kitabo profile already holds this phone (wa_onboarding_agree → phone_taken). */
  phoneTaken: string;
  askName: string;
  badName(why: Exclude<NameResult, { ok: true }>["why"]): string;
  walletsBody(name: string): string;
  walletsAgainBody: string;
  walletsButtons: readonly ReplyButton[];
  bankBody: string;
  bankButtons: readonly ReplyButton[];
  /** wallets_bank → first_upload: which books exist, then ask for the first document. */
  ready(wallets: Wallets | null, bank: boolean): string;
  /** Prefix for a re-asked question. */
  sorry: string;
  /** Prefix when a file arrives before setup is finished. */
  fileHeld: string;
  /** Prefix when a file arrives before consent (SEC-03). */
  fileHeldConsent: string;
  /** The short note after too many misses (D4: no loop). */
  useButtons: string;
  typeName: string;
}

const en: Strings = {
  consentBody: (c) =>
    "Hello! I'm Kitabo. I keep your shop's books from your mobile money statements, receipts and voice notes.\n\n" +
    `Before we start, please read the terms: ${c.termsUrl}\nand the privacy notice: ${c.privacyUrl}\n\n` +
    'Tapping "I agree" also lets AI read what you send and lets me send you a weekly summary.\n\n' +
    "I read nothing you send until you agree.",
  consentButtons: [
    { id: BUTTON.agree, title: "I agree" },
    { id: BUTTON.decline, title: "No thanks" },
  ],
  needsPhone:
    "Sorry, for now Kitabo needs a WhatsApp account with a phone number. " +
    "Please message us from a WhatsApp account that shows your number.",
  declined:
    "No problem. I've deleted what you sent and I won't keep your messages. " +
    "If you change your mind later, contact Kitabo support.",
  agreed: "Thank you! Your Kitabo account is ready.\n\nWhat is your shop's name?",
  phoneTaken:
    "This phone number already has a Kitabo account, so I can't make a new one. " +
    "Please contact Kitabo support and we'll help you.",
  askName: "What is your shop's name?",
  badName: (why) =>
    ({
      empty: "Please type your shop's name.",
      too_long: "That name is too long. Please use 80 characters or fewer.",
      link: "Please type just the shop's name, without a link.",
      reserved: "Please type your shop's name (for example: Nakato General Store).",
    })[why],
  walletsBody: (name) => `Thanks! I've saved "${name}".\n\nWhich mobile money wallets does the shop use?`,
  walletsAgainBody: "Which mobile money wallets does the shop use?",
  walletsButtons: [
    { id: BUTTON.mtn, title: "MTN MoMo" },
    { id: BUTTON.airtel, title: "Airtel Money" },
    { id: BUTTON.both, title: "Both" },
  ],
  bankBody: "Does the shop use a bank account too?",
  bankButtons: [
    { id: BUTTON.bankYes, title: "Yes" },
    { id: BUTTON.bankNo, title: "No" },
  ],
  ready: (wallets, bank) => {
    const books = ["Cash"];
    if (wallets === "mtn" || wallets === "both") books.push("MTN MoMo");
    if (wallets === "airtel" || wallets === "both") books.push("Airtel Money");
    if (bank) books.push("Bank account");
    const list = books.length === 1 ? books[0] : `${books.slice(0, -1).join(", ")} and ${books.at(-1)}`;
    return (
      `All set! Your books are: ${list}.\n\n` +
      "Now send me your first mobile money statement (PDF or CSV), or a photo of a receipt."
    );
  },
  sorry: "Sorry, I didn't understand that.",
  fileHeld: "Thanks, I'll read your file once setup is finished.",
  fileHeldConsent: "I'll keep your file unread until you agree. If you don't, I delete it after 24 hours.",
  useButtons: "Please tap one of the buttons above, or reply HELP to see the question again.",
  typeName: "Please type your shop's name, or reply HELP.",
};

const ALL: Record<Locale, Strings> = { en };

export function strings(locale: Locale = "en"): Strings {
  return ALL[locale];
}
