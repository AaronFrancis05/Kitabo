// text_llm@1.1.0 (aip §3, §4.3): an owner's typed or forwarded message → intent + transaction candidates.
// v1.1.0 (B13 SMS-patterns): prompt text_message@2; intent "notice" records nothing; every candidate gets a
// currency found by code (splitCurrency over the pack's table, else the business currency), never the model.
// tokenise phones (invariant 12) → "Business date" line + wrapDocument (invariants 4, 10) → run()
// (invariant 15) → code locates every excerpt, parses every amount and bounds every date; anything
// it can't confirm adds a review reason and is never "fixed" (invariants 3, 5, 7). Pure apart from run().
import { currencies as packCurrencies, ugMsisdn } from "@kitabo/country-packs";
import {
  addDays, parseAmountText, parseAmountWords, parseBusinessDate, parseTypedAmount, splitCurrency,
  type BusinessDate, type CurrencyUnit, type NumberWords,
} from "@kitabo/domain";
import { wrapDocument, type RandomBytes } from "../document.ts";
import { PhoneTokeniser, type PhonePattern, type PhoneTokenMap } from "../phone-tokens.ts";
import { run, type AiDeps } from "../run.ts";
import { ExcerptLocator, spanOf } from "./locate.ts";
import {
  MAX_TRANSACTIONS_PER_MESSAGE,
  TextMessageV2,
  VoiceMessage,
  type TextMessageV2Output,
  type TextTransactionV2Output,
} from "./text-message-schema.ts";
import {
  MAX_FUTURE_DAYS,
  MAX_PAST_DAYS,
  withReview,
  type CharLocator,
  type TextCandidate,
  type TextContext,
  type TextExtraction,
  type TextReviewReason,
} from "./text-types.ts";

export const TEXT_LLM_EXTRACTOR = { id: "text_llm", version: "1.1.0" } as const;
export const TEXT_MESSAGE_PROMPT = "text_message@2";
/** text_message@2 plus a section on transcripts and number words (B22 step 5a, V104). */
export const VOICE_MESSAGE_PROMPT = "voice_message@1";

export interface TextLlmContext extends TextContext {
  /** The country pack's mobile-number pattern; defaults to Uganda's. */
  msisdn?: PhonePattern;
  /** The country pack's currency table; defaults to currencies.json. */
  currencies?: readonly CurrencyUnit[];
  /** Set only by voiceLlm: the message is a transcript, so it gets the voice prompt and the spoken amount rules (ADR-0021). */
  spoken?: { extractor: { id: string; version: string }; numberWords: NumberWords };
}

const extractorOf = (ctx: TextLlmContext) => ctx.spoken?.extractor ?? TEXT_LLM_EXTRACTOR;
const versionOf = (ctx: TextLlmContext) => `${extractorOf(ctx).id}@${extractorOf(ctx).version}`;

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
    notice: null,
    language: null,
    candidates: [],
    flags: { instructions_seen: false },
    phoneTokens: new Map(),
    sms_pattern: null,
  };
}

function checkDate(t: TextTransactionV2Output, today: BusinessDate, reasons: TextReviewReason[]): string {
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

/** How many words on each side of a spoken amount are checked for the rest of a longer one. */
const AMOUNT_NEIGHBOURS = 5;
/** What a transcript writes after digits and parseTypedAmount refuses: "45000 shillings", "45,000.". */
const SPOKEN_TAIL = /(?:\s+(?:shillings?|ssiringi|ssilingi|siringi|silingi))?[.,;:!?]*$/i;

/**
 * Reads a spoken amount from the transcript itself: digits, else number words (ADR-0021 §4). Null, so nothing
 * is booked, when the model's excerpt isn't in the transcript (it may have turned words into digits), starts
 * with 0 (part of a phone number), or is only part of a longer amount: "emitwalo kkumi" in "emitwalo kkumi
 * n'ebiri" is 120,000, not 100,000.
 */
function readSpokenAmount(message: string, at: CharLocator | null, ctx: TextLlmContext, words: NumberWords, table: readonly CurrencyUnit[]): bigint | null {
  if (at === null) return null;
  const read = (text: string): bigint | null => {
    const unit = splitCurrency(text.replace(SPOKEN_TAIL, ""), table, ctx.currency);
    if (!unit.ok || /^0/.test(unit.rest)) return null;
    const typed = parseTypedAmount(unit.rest, unit.exponent);
    if (typed.ok) return typed.minor;
    if (typed.reason !== "no_numerals") return null;
    const spoken = parseAmountWords(unit.rest, unit.exponent, words);
    return spoken.ok ? spoken.minor : null;
  };
  const amount = read(message.slice(at.char_start, at.char_end));
  if (amount === null) return null;

  const after = [...message.slice(at.char_end).matchAll(/\S+/g)].slice(0, AMOUNT_NEIGHBOURS)
    .map((m) => message.slice(at.char_start, at.char_end + m.index + m[0].length));
  const before = [...message.slice(0, at.char_start).matchAll(/\S+/g)].slice(-AMOUNT_NEIGHBOURS)
    .map((m) => message.slice(m.index, at.char_end));
  const partOfLonger = [...after, ...before].some((text) => {
    const longer = read(text);
    return longer !== null && longer !== amount;
  });
  return partOfLonger ? null : amount;
}

/** Turns one validated model output into candidates. Exported for tests; extractText is the entry point. */
export function normaliseTextOutput(
  message: string,
  out: TextMessageV2Output,
  ctx: TextLlmContext,
  tokens: PhoneTokenMap,
  promptVersion: string,
): Pick<TextExtraction, "status" | "intent" | "notice" | "language" | "candidates" | "flags"> {
  const base = { intent: out.intent, notice: null, language: out.language, flags: { instructions_seen: out.flags.instructions_seen } };
  if (out.intent === "other") return { ...base, status: "not_bookkeeping", candidates: [] };
  // No money moved: nothing is recorded, whatever transactions the model listed (B20 tells the owner).
  if (out.intent === "notice") return { ...base, notice: { pattern_id: null, reason: null }, status: "ok", candidates: [] };
  // B20/B21 act on corrections and questions; any transactions the model listed with them are dropped.
  if (out.intent !== "record_transaction") return { ...base, status: "ok", candidates: [] };

  const today = parseBusinessDate(ctx.businessDate);
  const table = ctx.currencies ?? packCurrencies;
  const locator = new ExcerptLocator(message, ctx.msisdn ?? ugMsisdn, tokens);
  const overCap = out.transactions.length > MAX_TRANSACTIONS_PER_MESSAGE;

  const candidates = out.transactions.slice(0, MAX_TRANSACTIONS_PER_MESSAGE).map((t): TextCandidate => {
    const reasons: TextReviewReason[] = [];

    // Currency by code: the mark in amount_text, else the business currency. Unknown → no amount (invariant 3).
    const unit = splitCurrency(t.amount_text, table, ctx.currency);
    let amountMinor: bigint | null = null;
    let modelMinor: bigint | null = null;
    const amountAt = locator.locate(t.amount_text, "amount");
    if (!unit.ok) reasons.push("currency_unknown");
    else {
      const model = parseAmountText(t.amount_number, unit.exponent);
      modelMinor = model.ok ? model.minor : null;
      if (ctx.spoken) {
        amountMinor = readSpokenAmount(message, amountAt, ctx, ctx.spoken.numberWords, table);
        if (amountMinor === null) reasons.push("amount_not_code_checked");
      } else {
        const amount = parseTypedAmount(unit.rest, unit.exponent);
        if (!amount.ok) reasons.push(amount.reason === "no_numerals" ? "amount_not_code_checked" : "amount_unparsed");
        amountMinor = amount.ok ? amount.minor : null;
      }
      if (amountMinor !== null && amountMinor !== modelMinor) reasons.push("amount_disagrees");
    }

    const spans = [
      amountAt,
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
      amount_minor: amountMinor,
      currency: unit.ok ? unit.currency : null,
      model_amount_minor: modelMinor === null ? null : modelMinor.toString(),
      direction: t.direction,
      occurred_text: t.occurred_text,
      business_date: date,
      date_source: t.occurred_text === null ? "arrival" : "text",
      time_known: false,
      counterparty: { name: t.counterparty_name, phone_token: phoneToken },
      description: t.description,
      provider: null,
      kind_hint: null,
      external_ref: null,
      fee_text: null,
      fee_minor: null,
      balance_after_text: null,
      balance_after_minor: null,
      locator: spanOf(spans.filter((s) => s !== undefined)),
      extractor_version: versionOf(ctx),
      prompt_version: promptVersion,
      ...withReview(reasons),
    };
  });

  return { ...base, status: overCap ? "partial" : "ok", candidates };
}

/** One model call for one message. The caller (extractText) has already checked the length. */
export async function textLlm(message: string, ctx: TextLlmContext, deps: TextLlmDeps, tokeniser?: PhoneTokeniser): Promise<TextExtraction> {
  // A bad context is a programming error: throw before any call.
  parseBusinessDate(ctx.businessDate);
  if (!(ctx.currencies ?? packCurrencies).some((c) => c.code === ctx.currency)) {
    throw new RangeError(`Business currency ${ctx.currency} is not in the currency table`);
  }
  const t = tokeniser ?? new PhoneTokeniser(ctx.msisdn ?? ugMsisdn);
  const tokenised = t.tokenise(message);

  const r = await run<TextMessageV2Output>(deps, {
    ...(ctx.spoken
      ? { purpose: "voice_message", promptId: VOICE_MESSAGE_PROMPT, schema: VoiceMessage }
      : { purpose: "text_message", promptId: TEXT_MESSAGE_PROMPT, schema: TextMessageV2 }),
    user: textUserTurn(ctx.businessDate, tokenised, deps.randomBytes),
    businessId: ctx.businessId,
    sourceId: ctx.sourceId ?? null,
    job: ctx.job ?? null,
    extractorVersion: versionOf(ctx),
  });

  const result = emptyTextExtraction("ok", extractorOf(ctx), r.promptVersion);
  result.phoneTokens = t.map;
  if (r.outcome === "refused") return { ...result, status: "refused" };
  // A message this short can't legitimately fill 4,096 tokens, so truncation is treated as invalid.
  if (r.outcome !== "ok") return { ...result, status: "invalid_output" };
  return { ...result, ...normaliseTextOutput(message, r.data, ctx, t.map, r.promptVersion) };
}
