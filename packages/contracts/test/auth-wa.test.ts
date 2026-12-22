import { describe, expect, it } from "vitest";
import { WaSigninRedeemRequest, WaSigninStartResponse, WaSigninStatusRequest } from "../src/index.ts";

const secret = "a".repeat(43);
const id = "0b9f8a5e-3c1d-4f2a-9b7e-6d5c4b3a2f10";

describe("WhatsApp sign-in contracts (B23)", () => {
  it("accepts a start response", () => {
    const body = { signin_id: id, code: "7KQ2-M9XA", wa_me_url: "https://wa.me/256700000123?text=x", browser_secret: secret, expires_at: "2026-12-22T10:00:00Z" };
    expect(WaSigninStartResponse.parse(body)).toEqual(body);
  });

  it("refuses codes outside the alphabet, short secrets and extra fields", () => {
    expect(WaSigninStartResponse.shape.code.safeParse("7KQ2-M9XU").success).toBe(false);
    expect(WaSigninStatusRequest.safeParse({ signin_id: id, browser_secret: "short" }).success).toBe(false);
    expect(WaSigninRedeemRequest.safeParse({ link_token: secret, browser_secret: secret, user_id: id }).success).toBe(false);
    expect(WaSigninRedeemRequest.safeParse({ link_token: secret, browser_secret: secret }).success).toBe(true);
  });
});
