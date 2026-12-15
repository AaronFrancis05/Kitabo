// statement_page@1: one output schema for statement_lines@1 (text) and statement_scan@1 (scans),
// so both flow through one normaliser and one reconciliation path (B12 plan, Decisions).
// The model copies; code parses (aip §1). Every amount is text as printed; `amount_minor` is the
// model's own digit-string reading, used only as an agreement signal (invariant 3, B15).
// Every field is required and optional means nullable (V67, V12); length and pattern bounds are
// stripped from the wire schema and enforced by our own safeParse after every call.
import { z } from "zod";
import { defineOutputSchema } from "../output-schema.ts";

/** Most lines one call may return: a 60-line chunk (aip §4.2.5) plus headroom for wrapped rows. */
export const MAX_LINES_PER_CALL = 80;

const text = (max: number) => z.string().min(1).max(max);
const nullableText = (max: number) => text(max).nullable();

export const StatementHeader = z.strictObject({
  provider: z.enum(["mtn_momo", "airtel_money", "unknown"]),
  period_from_text: nullableText(40),
  period_to_text: nullableText(40),
  opening_balance_text: nullableText(40),
  closing_balance_text: nullableText(40),
  /** The last three digits of the wallet number, to match the account; never the full number. */
  wallet_last3: z.string().regex(/^\d{3}$/).nullable(),
});

export const StatementLine = z.strictObject({
  /** The row's number: the [n] printed before it in text input; counted from 1 on a scanned page. */
  line_no: z.number().int().min(1).max(10_000),
  occurred_text: text(40),
  amount_text: text(40),
  /** The model's reading in minor units, digits only. Never trusted; compared with code's parse. */
  amount_minor: z.string().regex(/^\d{1,15}$/),
  direction: z.enum(["in", "out"]),
  fee_text: nullableText(40),
  balance_after_text: nullableText(40),
  external_ref: nullableText(64),
  provider_txn_type: nullableText(40),
  counterparty_name: nullableText(80),
  /** A token like «P1» copied from the text; never a phone number. */
  phone_token: z.string().regex(/^«P[1-9][0-9]*»$/).nullable(),
  description: text(120),
});

export const StatementPageFlags = z.strictObject({
  legibility: z.enum(["good", "poor"]),
  instructions_seen: z.boolean(),
  not_a_financial_document: z.boolean(),
});

export const StatementPage = defineOutputSchema(
  "statement_page@1",
  z.strictObject({
    header: StatementHeader,
    lines: z.array(StatementLine).max(MAX_LINES_PER_CALL),
    flags: StatementPageFlags,
  }),
);

export type StatementPageOutput = z.infer<typeof StatementPage.zod>;
export type StatementLineOutput = z.infer<typeof StatementLine>;
