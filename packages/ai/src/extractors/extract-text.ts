// extractText: the entry point for an owner's text message (aip §4.3, B13).
// Length check (no call) → sms_regex on country-pack patterns (no call) → text_llm (one run()).
// Pure apart from run(): no DB writes and no logging of the text or the tokens, so a rerun is safe (#8).
import { ugMsisdn, ugSmsPatterns } from "@kitabo/country-packs";
import { PhoneTokeniser } from "../phone-tokens.ts";
import { smsRegex, SMS_REGEX_EXTRACTOR, validateSmsPatterns, type CompiledSmsPattern } from "./sms-regex.ts";
import { emptyTextExtraction, textLlm, type TextLlmContext, type TextLlmDeps } from "./text-llm.ts";
import type { TextExtraction } from "./text-types.ts";

/** A policy value, not a WhatsApp limit (B13 plan): longer messages are unreadable, with no call. */
export const MAX_TEXT_CHARS = 2000;

let ugPatterns: CompiledSmsPattern[] | null = null;
const defaultPatterns = () => (ugPatterns ??= validateSmsPatterns(ugSmsPatterns));

export interface ExtractTextDeps extends TextLlmDeps {
  /** Compiled country-pack SMS patterns; defaults to Uganda's (empty until Q35). */
  smsPatterns?: readonly CompiledSmsPattern[];
}

export async function extractText(message: string, ctx: TextLlmContext, deps: ExtractTextDeps): Promise<TextExtraction> {
  const trimmed = message.trim();
  if (trimmed === "" || trimmed.length > MAX_TEXT_CHARS) return emptyTextExtraction("unreadable");

  // One tokeniser for the message, so an SMS phone and a text_llm phone share one token space.
  const tokeniser = new PhoneTokeniser(ctx.msisdn ?? ugMsisdn);
  const sms = smsRegex(message, deps.smsPatterns ?? defaultPatterns(), { exponent: ctx.exponent, businessDate: ctx.businessDate, tokeniser });
  if (sms) {
    return {
      ...emptyTextExtraction("ok", SMS_REGEX_EXTRACTOR, null),
      intent: "record_transaction",
      candidates: sms.candidates,
      phoneTokens: tokeniser.map,
    };
  }
  return textLlm(message, ctx, deps, tokeniser);
}
