// B19 step 7 · input.ts: untrusted messages → Input (invariant 10), typed answers (D4), names (D11).
import { describe, expect, it } from "vitest";
import { BUTTON, cleanName, fold, isHelp, NAME_MAX, pick, toInput } from "../../../../src/system/whatsapp/onboarding/input.ts";

const interactive = (id: unknown) => ({
  type: "interactive",
  payload: { type: "interactive", interactive: { type: "button_reply", button_reply: { id, title: "x" } } },
});

describe("toInput", () => {
  it("accepts only the button ids Kitabo issues", () => {
    expect(toInput(interactive(BUTTON.agree))).toEqual({ kind: "button", id: "ob:agree" });
    expect(toInput(interactive("ob:admin"))).toEqual({ kind: "other", type: "interactive" });
    expect(toInput(interactive(7))).toEqual({ kind: "other", type: "interactive" });
    expect(toInput({ type: "interactive", payload: null })).toEqual({ kind: "other", type: "interactive" });
  });
  it("reads a text body, and refuses an empty or oversized one", () => {
    expect(toInput({ type: "text", payload: { text: { body: "Hi" } } })).toEqual({ kind: "text", text: "Hi" });
    expect(toInput({ type: "text", payload: { text: { body: "   " } } }).kind).toBe("other");
    expect(toInput({ type: "text", payload: { text: { body: "a".repeat(4097) } } }).kind).toBe("other");
    expect(toInput({ type: "text", payload: { text: "Hi" } }).kind).toBe("other");
  });
  it("names media by type, never reading its payload", () => {
    for (const type of ["image", "document", "audio", "video", "sticker"])
      expect(toInput({ type, payload: { [type]: { id: "1" } } })).toEqual({ kind: "media", type });
    expect(toInput({ type: "location", payload: {} })).toEqual({ kind: "other", type: "location" });
  });
  it("ignores a business_id or button id smuggled elsewhere in the payload (SEC-26)", () => {
    const msg = { type: "text", payload: { text: { body: "hello" }, business_id: "x", interactive: { button_reply: { id: BUTTON.agree } } } };
    expect(toInput(msg)).toEqual({ kind: "text", text: "hello" });
  });
});

describe("typed answers (D4)", () => {
  it("folds case, punctuation and spacing", () => {
    expect(fold("  No,   THANKS!! ")).toBe("no thanks");
    expect(fold("ＭＴＮ")).toBe("mtn");
  });
  it("picks a typed or tapped answer from the allowed set only", () => {
    const consent = [BUTTON.agree, BUTTON.decline] as const;
    expect(pick({ kind: "text", text: "Agree." }, consent)).toBe(BUTTON.agree);
    expect(pick({ kind: "text", text: "no thank you" }, consent)).toBe(BUTTON.decline);
    expect(pick({ kind: "text", text: "I agree to nothing" }, consent)).toBeNull();
    expect(pick({ kind: "button", id: BUTTON.mtn }, consent)).toBeNull();
    expect(pick({ kind: "text", text: "1" }, [BUTTON.mtn, BUTTON.airtel, BUTTON.both])).toBe(BUTTON.mtn);
    expect(pick({ kind: "media", type: "image" }, consent)).toBeNull();
  });
  it("recognises HELP", () => {
    expect(isHelp({ kind: "text", text: "Help!" })).toBe(true);
    expect(isHelp({ kind: "text", text: "help me" })).toBe(false);
  });
});

describe("cleanName (D11)", () => {
  it("strips control, format and bidi characters and collapses spaces", () => {
    expect(cleanName(" Nakato\t‮Store\u0000 \n")).toEqual({ ok: true, name: "Nakato Store" });
  });
  it("allows 80 characters, counted as a person counts them", () => {
    expect(cleanName("é".repeat(NAME_MAX)).ok).toBe(true);
    expect(cleanName("🛒".repeat(NAME_MAX))).toEqual({ ok: true, name: "🛒".repeat(NAME_MAX) });
    expect(cleanName("a".repeat(NAME_MAX + 1))).toEqual({ ok: false, why: "too_long" });
  });
  it("refuses empty names, links and our own answer words", () => {
    expect(cleanName("​ \u0007")).toEqual({ ok: false, why: "empty" });
    expect(cleanName("Shop http://x.example")).toEqual({ ok: false, why: "link" });
    expect(cleanName("WWW.shop.ug")).toEqual({ ok: false, why: "link" });
    expect(cleanName("Yes!")).toEqual({ ok: false, why: "reserved" });
    expect(cleanName("Yes Shop")).toEqual({ ok: true, name: "Yes Shop" });
  });
});
