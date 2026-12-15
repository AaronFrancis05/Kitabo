// text_llm@1.0.0 (aip §3, §4.3): an owner's typed or forwarded message → intent + transaction candidates.
// tokenise phones (invariant 12) → "Business date" line + wrapDocument (invariants 4, 10) → run()
// (invariant 15) → code locates every excerpt, parses every amount and bounds every date; anything
// it can't confirm adds a review reason and is never "fixed" (invariants 3, 5, 7). Pure apart from run().
import { ugMsisdn } from "@kitabo/country-packs";
import { addDays, parseBusinessDate, parseTypedAmount, type BusinessDate } from "@kitabo/domain";
import { wrapDocument, type RandomBytes } from "../document.ts";
import { PhoneTokeniser, type PhonePattern, type PhoneTokenMap } from "../phone-tokens.ts";
import { run, type AiDeps } from "../run.ts";
import { ExcerptLocator, spanOf } from "./locate.ts";
import { MAX_TRANSACTIONS_PER_MESSAGE, TextMessage, type TextMessageOutput, type TextTransactionOutput } from "./text-message-schema.ts";
import { withReview, type TextCandidate, type TextContext, type TextExtraction, type TextReviewReason } from "./text-types.ts";

export const TEXT_LLM_EXTRACTOR = { id: "text_llm", version: "1.0.0" } as const;
export const TEXT_MESSAGE_PROMPT = "text_message@1";
const EXTRACTOR_VERSION = `${TEXT_LLM_EXTRACTOR.id}@${TEXT_LLM_EXTRACTOR.version}`;

/** aip §7.3: a date more than this many days after the business date is impossible. */
const MAX_FUTURE_DAYS = 1;
/** Older than this is allowed, but flagged for review (B13 plan). */
const MAX_PAST_DAYS = 90;

export interface TextLlmContext extends TextContext {
  /** The country pack's mobile-number pattern; defaults to Uganda's. */
  msisdn?: PhonePattern;
}

export interface TextLlmDeps extends AiDeps {
  /** For the document nonce; tests pass a fixed source. */
  randomBytes?: RandomBytes;
}

/** The user turn: the business date (never in the system prompt, so one cache entry serves every tenant) + the wrapped message. */
export function textUserTurn(businessDate: string, tokenisedMessage: string, bytes?: RandomBytes): string {
  return `Business date: ${businessDate}\n\n${wrapDocument(tokenisedMessage, bytes)}`;
}

export function emptyTextExtraction(
  status: TextExtraction["status"],
  extractor: { id: string; version: string } = TEXT_LLM_EXTRACTOR,
  promptVersion: string | null = TEXT_MESSAGE_PROMPT,
): TextExtraction {
  return {
    status,
    extractor: { ...extractor },
    extractor_version: `${extractor.id}@${extractor.version}`,
    prompt_version: promptVersion,
    intent: null,
    language: null,
    candidates: [],
    flags: { instructions_seen: false },
    phoneTokens: new Map(),
  };
}

function checkDate(t: TextTransactionOutput, today: BusinessDate, reasons: TextReviewReason[]): string {
  if (t.occurred_text === null) return today; // no date words: the message's own business date
  if (t.occurred_date === null) {
    reasons.push("date_invalid");
    return today;
  }
  let d: BusinessDate;
  try {
    d = parseBusinessDate(t.occurred_date);
  } catch {
    reasons.push("date_invalid");
    return today;
  }
  if (d > addDays(today, MAX_FUTURE_DAYS)) reasons.push("date_in_future");
  else if (d < addDays(today, -MAX_PAST_DAYS)) reasons.push("date_older_than_90d");
  return d;
}

/** Turns one validated model output into candidates. Exported for tests; extractText is the entry point. */
export function normaliseTextOutput(
  message: string,
  out: TextMessageOutput,
  ctx: TextLlmContext,
  tokens: PhoneTokenMap,
  promptVersion: string,
): Pick<TextExtraction, "status" | "intent" | "language" | "candidates" | "flags"> {
  const base = { intent: out.intent, language: out.language, flags: { instructions_seen: out.flags.instructions_seen } };
  if (out.intent === "other") return { ...base, status: "not_bookkeeping", candidates: [] };
  // B20/B21 act on corrections and questions; any transactions the model listed with them are dropped.
  if (out.intent !== "record_transaction") return { ...base, status: "ok", candidates: [] };

  const today = parseBusinessDate(ctx.businessDate);
  const locator = new ExcerptLocator(message, ctx.msisdn ?? ugMsisdn, tokens);
  const overCap = out.transactions.length > MAX_TRANSACTIONS_PER_MESSAGE;

  const candidates = out.transactions.slice(0, MAX_TRANSACTIONS_PER_MESSAGE).map((t): TextCandidate => {
    const reasons: TextReviewReason[] = [];

    const amount = parseTypedAmount(t.amount_text, ctx.exponent);
    if (!amount.ok) reasons.push(amount.reason === "no_numerals" ? "amount_not_code_checked" : "amount_unparsed");
    else if (amount.minor !== BigInt(t.amount_minor)) reasons.push("amount_disagrees");

    const spans = [
      locator.locate(t.amount_text, "amount"),
      t.occurred_text === null ? undefined : locator.locate(t.occurred_text, "occurred"),
      locator.locate(t.description, "description"),
    ];
    if (spans.includes(null)) reasons.push("excerpt_not_found");

    const date = checkDate(t, today, reasons);

    let phoneToken = t.phone_token;
    if (phoneToken !== null && !tokens.has(phoneToken)) {
      reasons.push("unknown_phone_token");
      phoneToken = null;
    }
    if (out.flags.instructions_seen) reasons.push("instructions_seen");
    if (overCap) reasons.push("too_many_transactions");

    return {
      amount_text: t.amount_text,
      amount_minor: amount.ok ? amount.minor : null,
      model_amount_minor: t.amount_minor,
      direction: t.direction,
      occurred_text: t.occurred_text,
      business_date: date,
      time_known: false,
      counterparty: { name: t.counterparty_name, phone_token: phoneToken },
      description: t.description,
      external_ref: null,
      fee_text: null,
      fee_minor: null,
      balance_after_text: null,
      balance_after_minor: null,
      locator: spanOf(spans.filter((s) => s !== undefined)),
      extractor_version: EXTRACTOR_VERSION,
      prompt_version: promptVersion,
      ...withReview(reasons),
    };
  });

  return { ...base, status: overCap ? "partial" : "ok", candidates };
}

/** One model call for one message. The caller (extractText) has already checked the length. */
export async function textLlm(message: string, ctx: TextLlmContext, deps: TextLlmDeps, tokeniser?: PhoneTokeniser): Promise<TextExtraction> {
  parseBusinessDate(ctx.businessDate); // a bad context is a programming error: throw before any call
  const t = tokeniser ?? new PhoneTokeniser(ctx.msisdn ?? ugMsisdn);
  const tokenised = t.tokenise(message);

  const r = await run<TextMessageOutput>(deps, {
    purpose: "text_message",
    promptId: TEXT_MESSAGE_PROMPT,
    schema: TextMessage,
    user: textUserTurn(ctx.businessDate, tokenised, deps.randomBytes),
    businessId: ctx.businessId,
    sourceId: ctx.sourceId ?? null,
    job: ctx.job ?? null,
    extractorVersion: EXTRACTOR_VERSION,
  });

  const result = emptyTextExtraction("ok", TEXT_LLM_EXTRACTOR, r.promptVersion);
  result.phoneTokens = t.map;
  if (r.outcome === "refused") return { ...result, status: "refused" };
  // A message this short can't legitimately fill 4,096 tokens, so truncation is treated as invalid.
  if (r.outcome !== "ok") return { ...result, status: "invalid_output" };
  return { ...result, ...normaliseTextOutput(message, r.data, ctx, t.map, r.promptVersion) };
}
