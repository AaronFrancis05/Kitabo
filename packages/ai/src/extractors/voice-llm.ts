// voice_llm@1.0.0 (ADR-0021, aip §4.3): a voice transcript → transaction candidates with a time locator.
// text_llm's checks with the voice prompt (voice_message@1), under its own id, whose base score keeps every
// voice row in review (invariant 7). It calls textLlm directly, never extractText: a spoken SMS wording must not reach the SMS
// patterns, whose base would let it confirm (D6). Amounts are read more strictly than typed ones (text-llm.ts).
import { ugMsisdn, ugNumberWords } from "@kitabo/country-packs";
import type { NumberWords } from "@kitabo/domain";
import type { SpeechSegment, Transcript } from "../speech/speech-to-text.ts";
import { emptyTextExtraction, textLlm, VOICE_MESSAGE_PROMPT, type TextLlmContext, type TextLlmDeps } from "./text-llm.ts";
import type { CharLocator, TextCandidate, TextExtraction } from "./text-types.ts";

export const VOICE_LLM_EXTRACTOR = { id: "voice_llm", version: "1.0.0" } as const;
/** Twice the typed limit: two minutes of quick speech can pass 2,000 characters. A policy value, not measured. */
export const MAX_TRANSCRIPT_CHARS = 4000;

/** Milliseconds in the clip (domain.md §6). */
export interface TimeLocator {
  start_ms: number;
  end_ms: number;
}

export interface VoiceCandidate extends TextCandidate {
  /** `locator` is the span in the transcript, for the excerpt; this is the proof that gets stored (invariant 5). */
  time_locator: TimeLocator;
}

export interface VoiceExtraction extends TextExtraction {
  candidates: VoiceCandidate[];
}

export interface VoiceContext extends Omit<TextLlmContext, "spoken" | "msisdn"> {
  /** Length of the clip, read from the file by code. */
  durationMs: number;
  /** The country pack's number words; defaults to Uganda's. */
  numberWords?: NumberWords;
}

/** Where each segment sits in the transcript; null when the segments and the transcript don't line up. */
function segmentSpans(text: string, segments: readonly SpeechSegment[] | null): (CharLocator & TimeLocator)[] | null {
  if (!segments) return null;
  const spans: (CharLocator & TimeLocator)[] = [];
  let from = 0;
  for (const s of segments) {
    if (s.text === "") continue;
    const at = text.indexOf(s.text, from);
    if (at === -1) return null;
    from = at + s.text.length;
    spans.push({ char_start: at, char_end: from, start_ms: s.start_ms, end_ms: s.end_ms });
  }
  return spans;
}

/** From the first to the last segment the payment's text overlaps; the whole clip when that can't be known (V102). */
export function timeLocator(transcript: Transcript, span: CharLocator | null, durationMs: number): TimeLocator {
  const spans = span && segmentSpans(transcript.text, transcript.segments);
  const hit = spans ? spans.filter((s) => s.char_start < span.char_end && s.char_end > span.char_start) : [];
  if (hit.length === 0) return { start_ms: 0, end_ms: durationMs };
  return { start_ms: Math.min(...hit.map((s) => s.start_ms)), end_ms: Math.max(...hit.map((s) => s.end_ms)) };
}

export async function voiceLlm(transcript: Transcript, ctx: VoiceContext, deps: TextLlmDeps): Promise<VoiceExtraction> {
  const { durationMs, numberWords = ugNumberWords, ...text } = ctx;
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new RangeError("durationMs must be a positive integer");
  if (transcript.text.trim() === "" || transcript.text.length > MAX_TRANSCRIPT_CHARS) {
    return { ...emptyTextExtraction("unreadable", VOICE_LLM_EXTRACTOR, VOICE_MESSAGE_PROMPT), candidates: [] };
  }
  const r = await textLlm(transcript.text, {
    ...text,
    msisdn: { country_code: ugMsisdn.country_code, pattern: ugMsisdn.spoken_pattern },
    spoken: { extractor: VOICE_LLM_EXTRACTOR, numberWords },
  }, deps);
  return { ...r, candidates: r.candidates.map((c) => ({ ...c, time_locator: timeLocator(transcript, c.locator, durationMs) })) };
}
