import { describe, expect, it } from "vitest";
import { AccountSetupRequest, AccountSetupResponse, ErrorCode } from "../src/index.ts";

const ok = { shop_name: "  Nakato Stores ", wallets: ["mtn", "bank"], agree: true };

describe("AccountSetupRequest (B23)", () => {
  it("accepts a valid body, trims the name and drops unknown keys such as user_id", () => {
    const parsed = AccountSetupRequest.parse({ ...ok, user_id: "8c3f1e2a-5b6d-4c7e-9f80-1a2b3c4d5e6f" });
    expect(parsed).toEqual({ shop_name: "Nakato Stores", wallets: ["mtn", "bank"], agree: true });
    expect("user_id" in parsed).toBe(false);
  });

  it("accepts cash only (no wallets) and 80 characters", () => {
    expect(AccountSetupRequest.safeParse({ ...ok, wallets: [], shop_name: "a".repeat(80) }).success).toBe(true);
  });

  it.each([
    ["an empty name", { shop_name: "   " }],
    ["81 characters", { shop_name: "a".repeat(81) }],
    ["a control character", { shop_name: "Shop\u0007" }],
    ["a newline", { shop_name: "Shop\nTwo" }],
    ["a link", { shop_name: "see https://x.test" }],
    ["a www link", { shop_name: "WWW.shop.test" }],
    ["an unknown wallet", { wallets: ["mpesa"] }],
    ["a repeated wallet", { wallets: ["mtn", "mtn"] }],
    ["no consent", { agree: false }],
    ["consent as a string", { agree: "true" }],
  ])("rejects %s", (_label, patch) => {
    expect(AccountSetupRequest.safeParse({ ...ok, ...patch }).success).toBe(false);
  });

  it("rejects a missing field", () => {
    expect(AccountSetupRequest.safeParse({ shop_name: "Shop", wallets: [] }).success).toBe(false);
  });
});

describe("AccountSetupResponse and already_set_up", () => {
  it("needs a uuid business_id", () => {
    expect(AccountSetupResponse.safeParse({ business_id: "0b9f8a5e-3c1d-4f2a-9b7e-6d5c4b3a2f10" }).success).toBe(true);
    expect(AccountSetupResponse.safeParse({ business_id: "x" }).success).toBe(false);
  });

  it("already_set_up is an error code", () => {
    expect(ErrorCode.safeParse("already_set_up").success).toBe(true);
  });
});
