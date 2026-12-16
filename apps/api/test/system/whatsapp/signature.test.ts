// Invariant 11 / SEC-01: Meta's signature is checked over the raw bytes, in constant time.
import { describe, expect, it } from "vitest";
import { signWhatsApp, verifySignature } from "../../../src/system/whatsapp/signature.ts";

const SECRET = "app-secret";
const BODY = new TextEncoder().encode('{"a":1}');
// openssl: printf '{"a":1}' | openssl dgst -sha256 -hmac app-secret
const VECTOR = "sha256=a2ac6607a24977f9757e6d78319ae1660ad42ffeee0ee3f0dff30a92bcf85448";

describe("verifySignature", () => {
  it("matches an independently computed vector", () => {
    expect(signWhatsApp(SECRET, BODY)).toBe(VECTOR);
  });
  it("accepts a valid signature", () => {
    expect(verifySignature(SECRET, BODY, VECTOR)).toBe(true);
  });
  it("accepts upper-case hex", () => {
    expect(verifySignature(SECRET, BODY, VECTOR.toUpperCase())).toBe(true);
  });
  it("refuses a missing header", () => {
    expect(verifySignature(SECRET, BODY, undefined)).toBe(false);
    expect(verifySignature(SECRET, BODY, "")).toBe(false);
  });
  it("refuses a wrong secret", () => {
    expect(verifySignature("other-secret", BODY, VECTOR)).toBe(false);
  });
  it("refuses a modified body", () => {
    expect(verifySignature(SECRET, new TextEncoder().encode('{"a":2}'), VECTOR)).toBe(false);
  });
  it("refuses a re-serialised body with the same meaning", () => {
    expect(verifySignature(SECRET, new TextEncoder().encode('{ "a": 1 }'), VECTOR)).toBe(false);
  });
  it("refuses a wrong length or a malformed header", () => {
    expect(verifySignature(SECRET, BODY, VECTOR.slice(0, -2))).toBe(false);
    expect(verifySignature(SECRET, BODY, `${VECTOR}00`)).toBe(false);
    expect(verifySignature(SECRET, BODY, VECTOR.replace("sha256=", "sha1="))).toBe(false);
    expect(verifySignature(SECRET, BODY, VECTOR.slice("sha256=".length))).toBe(false);
  });
});
