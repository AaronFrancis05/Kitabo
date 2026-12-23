// B23 step 9 · flows §8: a number is connected only when its link row holds a shop in a linked state.
import { describe, expect, it } from "vitest";
import { senderOf, STATES } from "../../../../src/system/whatsapp/onboarding/machine.ts";
import { signupReply } from "../../../../src/system/whatsapp/onboarding/strings.ts";
import { MAX_REPLY_CHARS } from "../../../../src/system/whatsapp/send.ts";

const SHOP = "8d3f0f5e-1f7a-4d43-9c55-0a6f3c1b2d33";

describe("senderOf", () => {
  it("no link row, or a disconnected one, is unknown", () => {
    expect(senderOf(null)).toEqual({ kind: "unknown" });
    expect(senderOf({ state: "new_number", business_id: null })).toEqual({ kind: "unknown" });
  });
  it.each(STATES)("%s: connected only when linked, and never without a shop", (state) => {
    const linked = state === "first_upload" || state === "active";
    expect(senderOf({ state, business_id: SHOP })).toEqual(linked ? { kind: "connected", businessId: SHOP } : { kind: "unknown" });
    expect(senderOf({ state, business_id: null })).toEqual({ kind: "unknown" });
  });
});

describe("signupReply", () => {
  it("names the signup page and stays under 600 characters with a long address", () => {
    expect(signupReply("https://kitabo.test/signup")).toBe(
      "Kitabo works with an account. Sign up at https://kitabo.test/signup, then connect this WhatsApp from the web.",
    );
    expect([...signupReply(`https://${"a".repeat(200)}.example/signup`)].length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
  });
});
