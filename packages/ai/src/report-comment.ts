// The monthly report's comment (B25, ADR-0051 §3): what the model is asked, and the checks its sentences must pass.
// The model writes no number and never says which way a figure moved: it places names such as {profit}, and
// code puts the words in. Pure, so the evals and the API judge a sentence the same way (invariant 10).
import { z } from "zod";
import { defineOutputSchema } from "./output-schema.ts";

export const REPORT_COMMENT = "report_comment";
export const REPORT_COMMENT_PROMPT = "report_comment@1";
/** ai_usage.extractor_version: the rules below. Bump it when they change. */
export const REPORT_COMMENT_VERSION = "report_comment@1.0.0";

/** Every name the model may use. A month offers only the ones its figures have. */
export const COMMENT_PLACEHOLDERS = [
  "month", "month_before", "sales", "other_income", "costs", "profit", "loss",
  "top_cost_name", "top_cost", "second_cost_name", "second_cost", "sales_change", "costs_change", "profit_change",
] as const;
export type CommentPlaceholder = (typeof COMMENT_PLACEHOLDERS)[number];
export type CommentValues = Partial<Record<CommentPlaceholder, string>>;

export const COMMENT_SENTENCE_MAX = 160;
export const ReportCommentOutput = defineOutputSchema("report_comment@1", z.object({
  sentences: z.array(z.string().min(1).max(COMMENT_SENTENCE_MAX)).min(1).max(3),
}).strict());

export interface CommentFacts {
  /** Each name on offer, with the words code will put there. */
  placeholders: CommentValues;
  /** Costs, biggest first, under Kitabo's own category names. */
  costs: { name: string; amount: string; month_before: string | null }[];
}
/** The user turn: figures code worked out, and nothing a person typed. */
export const commentUserTurn = (facts: CommentFacts): string => JSON.stringify(facts);

/** All a sentence may hold once its placeholders are out. No digit, percent sign, symbol, link or control character. */
const PLAIN = /^[A-Za-z .,;:'’!?()-]*$/;
const NUMBER_WORDS = "two three four five six seven eight nine ten eleven twelve dozen dozens twenty thirty forty fifty sixty seventy eighty ninety hundred hundreds thousand thousands million millions billion half halves halved third thirds quarter quarters double doubled doubles twice triple tripled percent percentage";
/** Which way a figure moved is code's to say, through {sales_change} and the like. */
const DIRECTION_WORDS = "up down rise rises rose risen rising raised fall falls fell fallen falling drop drops dropped dropping grow grows grew grown growing growth increase increases increased increasing decrease decreases decreased decreasing decline declines declined declining higher lower fewer better worse improve improved improvement";
/** ADR-0051 §3: Kitabo gives no tax figure (invariant 14) and promises no loan. */
const SUBJECT_WORDS = "tax taxes taxed taxable taxation ura vat loan loans lend lender lenders lending borrow borrowed borrowing credit guarantee guarantees guaranteed";
const REFUSED = new Set(`${NUMBER_WORDS} ${DIRECTION_WORDS} ${SUBJECT_WORDS}`.split(" "));
const REFUSED_PHRASES = /\b(more|less) than\b/i;

export type CommentFault = "digit" | "placeholder" | "characters" | "word";

/** Why this sentence can't be printed, or null. `offered`: the names this month has. */
export function commentFault(sentence: string, offered: ReadonlySet<string>): CommentFault | null {
  const names = [...sentence.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]!);
  const words = sentence.replace(/\{[^{}]*\}/g, " ");
  if (names.some((n) => !offered.has(n)) || /[{}]/.test(words)) return "placeholder";
  if (!PLAIN.test(words)) return /\p{N}/u.test(words) ? "digit" : "characters";
  if (REFUSED_PHRASES.test(words) || words.toLowerCase().split(/[^a-z]+/).some((w) => REFUSED.has(w))) return "word";
  return /[.!?]$/.test(sentence.trimEnd()) ? null : "characters";
}

/** The comment as printed, or null when any sentence fails its check. The words come from code only. */
export function fillComment(sentences: readonly string[], values: CommentValues): string | null {
  const offered = new Set(Object.keys(values));
  if (sentences.length === 0 || sentences.some((s) => commentFault(s, offered) !== null)) return null;
  return sentences.map((s) => {
    // A function, so "$&" inside a shop's own category name stays text.
    const filled = s.trim().replace(/\{([a-z_]+)\}/g, (_, name: string) => values[name as CommentPlaceholder]!);
    return filled.charAt(0).toUpperCase() + filled.slice(1);
  }).join(" ");
}
