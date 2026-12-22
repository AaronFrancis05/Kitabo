// B22 step 8: the voice-note copy and reply keys. Pure apart from a memory messenger.
import { describe, expect, it } from "vitest";
import {
  VOICE_LANGUAGE_ASK, VOICE_LANGUAGE_BUTTONS, voiceLanguageAnswer, voiceLanguageSavedText, voiceNoAmountText,
} from "../../../src/system/books/voice.ts";
import { MAX_REPLY_CHARS } from "../../../src/system/whatsapp/send.ts";

const len = (s: string) => [...s].length;

describe("voice-note copy (plan: owner-facing copy)", () => {
  it("asks for the language with two buttons, under the reply limit", () => {
    expect(len(VOICE_LANGUAGE_ASK)).toBeLessThanOrEqual(MAX_REPLY_CHARS);
    expect(VOICE_LANGUAGE_BUTTONS.map((b) => [b.id, b.title])).toEqual([["vl:lug", "Luganda"], ["vl:eng", "English"]]);
  });

  it("says what was heard and asks for digits; never a guessed amount (D2)", () => {
    expect(voiceNoAmountText(["nguze sukaali"], false)).toBe(
      "I heard: “nguze sukaali”. I couldn't get the amount. Please type it with numbers, like: paid sugar 45,000.",
    );
    expect(voiceNoAmountText(["sukaali"], true)).toBe(
      "I added the rest, but I couldn't get the amount in: “sukaali”. Please type it with numbers, like: paid sugar 45,000.",
    );
    expect(voiceNoAmountText([], false)).toBe("I couldn't get the amount. Please type it with numbers, like: paid sugar 45,000.");
  });

  it("quotes at most two parts and stays under 600 for the longest excerpts", () => {
    const long = "x".repeat(200);
    const t = voiceNoAmountText([long, long, long], true);
    expect(t.split(long)).toHaveLength(3);
    expect(len(t)).toBeLessThanOrEqual(MAX_REPLY_CHARS);
  });
});

describe("the language answer (step 9)", () => {
  const tap = (id: string) => ({ type: "interactive", payload: { interactive: { type: "button_reply", button_reply: { id, title: "x" } } } });
  const text = (body: string) => ({ type: "text", payload: { text: { body } } });

  it("reads both buttons, and only them", () => {
    for (const b of VOICE_LANGUAGE_BUTTONS) expect(voiceLanguageAnswer(tap(b.id))?.language).toBe(b.id.slice(3));
    expect(voiceLanguageAnswer(tap("vl:fra"))).toBeNull();
    expect(voiceLanguageAnswer(tap("rv:00000000-0000-0000-0000-000000000000:y"))).toBeNull();
  });

  it("'voice luganda' / 'voice english' count at any time; the bare word only while none is saved", () => {
    expect(voiceLanguageAnswer(text("Voice  Luganda!"))).toEqual({ language: "lug", needsUnset: false });
    expect(voiceLanguageAnswer(text("voice english"))).toEqual({ language: "eng", needsUnset: false });
    expect(voiceLanguageAnswer(text("English"))).toEqual({ language: "eng", needsUnset: true });
    expect(voiceLanguageAnswer(text("luganda."))).toEqual({ language: "lug", needsUnset: true });
  });

  it("a book line that mentions a language is no answer", () => {
    for (const t of ["paid english teacher 50,000", "voice luganda please 5000", "sold luganda books 20000", ""]) {
      expect(voiceLanguageAnswer(text(t))).toBeNull();
    }
    expect(voiceLanguageAnswer({ type: "audio", payload: {} })).toBeNull();
  });

  it("the saved reply is under the limit", () => {
    for (const l of ["lug", "eng"] as const) expect(len(voiceLanguageSavedText(l))).toBeLessThanOrEqual(MAX_REPLY_CHARS);
  });
});
