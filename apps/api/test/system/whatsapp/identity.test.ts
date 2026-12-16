// ADR-0018 / D11: phones become HMAC("phone:" + E.164) + mask; BSUIDs are checked.
import { describe, expect, it } from "vitest";
import { isBsuid, phoneHash, phoneIdentity, phoneMask, toE164 } from "../../../src/system/whatsapp/identity.ts";

const PEPPER = "test-pepper-0123456789abcdef0123456789";
// Pinned with openssl: printf 'phone:+256712345123' | openssl dgst -sha256 -hmac <PEPPER>.
// B19 and B23 must reproduce this exact value.
const VECTOR = "ed6d2d074fe18511c40440edb3e52dfd9e9a9eef19cfdbc63369fe4397f89fc1";

describe("phone identity", () => {
  it("pins the phone-hash vector", () => {
    expect(phoneHash(PEPPER, "+256712345123")).toBe(VECTOR);
  });
  it("hashes wa_id with or without + the same way", () => {
    expect(phoneIdentity(PEPPER, "256712345123")).toEqual({ phone_hash: VECTOR, phone_masked: "2567XXXXX123" });
    expect(phoneIdentity(PEPPER, "+256712345123")?.phone_hash).toBe(VECTOR);
  });
  it("masks other lengths to first 4, X, last 3", () => {
    expect(phoneMask("+14155550123")).toBe("1415XXXX123");
  });
  it("returns null for a missing or non-phone wa_id", () => {
    expect(phoneIdentity(PEPPER, undefined)).toBeNull();
    expect(phoneIdentity(PEPPER, "UG.abc123")).toBeNull();
    expect(toE164("0712345123")).toBeNull();
  });
  it("checks BSUIDs like the database does", () => {
    expect(isBsuid("UG.abc123")).toBe(true);
    expect(isBsuid("256712345123")).toBe(false);
    expect(isBsuid("ug.abc")).toBe(false);
    expect(isBsuid(`UG.${"a".repeat(129)}`)).toBe(false);
  });
});
