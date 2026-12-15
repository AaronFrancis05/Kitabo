// categorise@1: the model stage's output (aip §6 step 3, B15 plan Design 3). The model only proposes a kind
// and a category code per row; code checks every code against the business's list and every kind against
// the category and the direction (invariant 10). It never returns a confidence, a status or an account.
// Every field is required (V67); length and count bounds are stripped from the wire schema (V12) and enforced
// by our own safeParse after every call.
import { KINDS } from "@kitabo/domain";
import { z } from "zod";
import { defineOutputSchema } from "../output-schema.ts";

/** Most rows in one model call (aip §6). */
export const CATEGORISE_BATCH_MAX = 50;
/**
 * The schema allows more rows than a batch holds, so an over-long answer reaches code (which drops unknown
 * and duplicate refs) instead of failing validation for the whole batch.
 */
const MAX_ROWS_IN_OUTPUT = 100;
/** Most alternatives code keeps; they become the owner's reply buttons (3 buttons in all, flows.md §2). */
export const MAX_ALTERNATIVES = 2;

/**
 * A plain string, not a per-business enum, so the schema is the same for every tenant (aip §6). No pattern,
 * so one odd code fails only its own row's check in code, not the whole batch's validation.
 */
const categoryCode = z.string().min(1).max(48);
const kind = z.enum(KINDS);
const choice = z.strictObject({ kind, category_code: categoryCode });

export const CategoriseRowOutput = z.strictObject({
  /** The row's ref exactly as sent (a short batch-local id such as "r7"). */
  ref: z.string().min(1).max(16),
  kind,
  category_code: categoryCode,
  alternatives: z.array(choice).max(MAX_ALTERNATIVES),
});

export const Categorise = defineOutputSchema(
  "categorise@1",
  z.strictObject({
    rows: z.array(CategoriseRowOutput).max(MAX_ROWS_IN_OUTPUT),
    flags: z.strictObject({ instructions_seen: z.boolean() }),
  }),
);

export type CategoriseOutput = z.infer<typeof Categorise.zod>;
export type CategoriseRowOutputT = z.infer<typeof CategoriseRowOutput>;
