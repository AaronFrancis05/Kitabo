// text_message@1 and @2: output schemas for an owner's typed or forwarded message (B13, B13 SMS-patterns).
// The model copies and classifies; code locates every excerpt and parses every amount (aip §1).
// `amount_minor` is the model's own digit-string reading, used only as an agreement signal (invariant 3).
// Every field is required and optional means nullable (V67, V12); length, count and pattern bounds
// are stripped from the wire schema and enforced by our own safeParse after every call.
import { z } from "zod";
import { defineOutputSchema } from "../output-schema.ts";

/** Most transactions code keeps from one message; more → status partial + review (B13 plan). */
export const MAX_TRANSACTIONS_PER_MESSAGE = 10;
/** The schema allows more, so an over-long list reaches code (and review) instead of failing validation. */
const MAX_TRANSACTIONS_IN_OUTPUT = 30;

const text = (max: number) => z.string().min(1).max(max);
const nullableText = (max: number) => text(max).nullable();

export const TextTransaction = z.strictObject({
  /** Verbatim excerpt of the amount as written: "300k", "45,000/=", "UGX 25,000". */
  amount_text: text(40),
  /** The model's reading in whole minor units, digits only. Never trusted; compared with code's parse. */
  amount_minor: z.string().regex(/^\d{1,15}$/),
  direction: z.enum(["in", "out"]),
  /** Verbatim excerpt of the date words ("yesterday", "on Monday", "12/12"); null when none. */
  occurred_text: nullableText(60),
  /** The model's resolution of occurred_text against the business date; null when occurred_text is null. */
  occurred_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  counterparty_name: nullableText(80),
  /** A token like «P1» copied from the text; never a phone number. */
  phone_token: z.string().regex(/^«P[1-9][0-9]*»$/).nullable(),
  /** Verbatim excerpt of the message that describes this transaction. */
  description: text(120),
});

export const TextMessage = defineOutputSchema(
  "text_message@1",
  z.strictObject({
    intent: z.enum(["record_transaction", "correction", "question_about_books", "other"]),
    language: z.enum(["en", "lg", "mixed", "other"]),
    transactions: z.array(TextTransaction).max(MAX_TRANSACTIONS_IN_OUTPUT),
    flags: z.strictObject({ instructions_seen: z.boolean() }),
  }),
);

export type TextMessageOutput = z.infer<typeof TextMessage.zod>;
export type TextTransactionOutput = z.infer<typeof TextTransaction>;

// text_message@2 (B13 SMS-patterns follow-up): adds intent "notice" (a forwarded SMS where no money moved)
// and replaces amount_minor with amount_number, a plain decimal as the model reads it ("300000", "23.60").
// Code scales it by the code-derived currency's exponent, so the cross-check works for USD too.
export const TextTransactionV2 = TextTransaction.omit({ amount_minor: true }).extend({
  /** The model's reading as a plain number: digits and at most one ".". Never trusted; compared with code's parse. */
  amount_number: z.string().regex(/^\d{1,15}(?:\.\d{1,6})?$/),
});

const MessageV2 = z.strictObject({
  intent: z.enum(["record_transaction", "correction", "question_about_books", "notice", "other"]),
  language: z.enum(["en", "lg", "mixed", "other"]),
  transactions: z.array(TextTransactionV2).max(MAX_TRANSACTIONS_IN_OUTPUT),
  flags: z.strictObject({ instructions_seen: z.boolean() }),
});
export const TextMessageV2 = defineOutputSchema("text_message@2", MessageV2);

/** The longest amount parseAmountWords reads: "busiriivu busatu mu mitwalo etaano mu nkumi ttaano" is already past 40. */
const MAX_SPOKEN_AMOUNT = 150;

// voice_message@1 (B22, ADR-0021): text_message@2's shape with room for an amount spoken in words. With the
// typed limit, one long amount would fail validation and lose the whole voice note.
export const VoiceMessage = defineOutputSchema(
  "voice_message@1",
  MessageV2.extend({
    transactions: z.array(TextTransactionV2.extend({ amount_text: text(MAX_SPOKEN_AMOUNT) })).max(MAX_TRANSACTIONS_IN_OUTPUT),
  }),
);

export type TextMessageV2Output = z.infer<typeof TextMessageV2.zod>;
export type TextTransactionV2Output = z.infer<typeof TextTransactionV2>;
