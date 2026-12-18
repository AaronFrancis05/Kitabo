// B21 step 4 · counterparty keys (plan D6, domain.md §9, invariant 12). Invented names and numbers only.
import { describe, expect, it } from "vitest";
import { counterpartyOf } from "../../../src/system/books/plan.ts";
import { counterpartyNameKey, foldName, phoneHash } from "../../../src/system/whatsapp/identity.ts";

const PEPPER = "b21-test-pepper-0123456789abcdef0123";
const PHONES = new Map([["«P1»", "+256772123456"]]);

describe("counterpartyOf (D6)", () => {
  it("a phone the reader tokenised keys by the dom §9 phone_hash, with its mask and name", () => {
    const cp = counterpartyOf(PEPPER, "JANE DOE", "«P1»", PHONES);
    expect(cp).toEqual({ key: phoneHash(PEPPER, "+256772123456"), by: "phone", display_name: "JANE DOE", phone_masked: "2567XXXXX456" });
    expect(cp!.key).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(cp)).not.toContain("772123456"); // invariant 12: never the raw phone
  });
  it("phone wins over name: the same phone under two names is one key", () => {
    expect(counterpartyOf(PEPPER, "JANE DOE", "«P1»", PHONES)!.key).toBe(counterpartyOf(PEPPER, "J. Doe", "«P1»", PHONES)!.key);
  });
  it("a name alone keys by an HMAC of the folded name", () => {
    const cp = counterpartyOf(PEPPER, "Mukasa Traders", null, new Map());
    expect(cp).toEqual({ key: counterpartyNameKey(PEPPER, "Mukasa Traders"), by: "name", display_name: "Mukasa Traders", phone_masked: null });
    expect(cp!.key).toMatch(/^[0-9a-f]{64}$/);
    expect(cp!.key).not.toBe(phoneHash(PEPPER, "Mukasa Traders"));
  });
  it("the same name in another case, spacing or punctuation is the same key", () => {
    const k = (n: string) => counterpartyOf(PEPPER, n, null, new Map())!.key;
    expect(k("MUKASA  TRADERS")).toBe(k("Mukasa Traders"));
    expect(k(" mukasa traders. ")).toBe(k("Mukasa Traders"));
    expect(k("Mukasa Traders Ltd")).not.toBe(k("Mukasa Traders"));
  });
  it("neither a name nor a resolvable phone → no counterparty", () => {
    expect(counterpartyOf(PEPPER, null, null, new Map())).toBeNull();
    expect(counterpartyOf(PEPPER, "   ", null, new Map())).toBeNull();
    expect(counterpartyOf(PEPPER, "...", null, new Map())).toBeNull();
    expect(counterpartyOf(PEPPER, null, "«P9»", PHONES)).toBeNull(); // a token the map doesn't hold
  });
  it("a name that holds a phone number is never a key nor shown (invariant 12)", () => {
    expect(counterpartyOf(PEPPER, "0772123456", null, new Map())).toBeNull();
    expect(counterpartyOf(PEPPER, "«P1»", null, new Map())).toBeNull();
    expect(counterpartyOf(PEPPER, "Shop 0772123456", "«P1»", PHONES)).toMatchObject({ by: "phone", display_name: null });
  });
  it("a long name is clipped for display; the key is per pepper", () => {
    const long = "A".repeat(200);
    expect(counterpartyOf(PEPPER, long, null, new Map())!.display_name!.length).toBeLessThanOrEqual(80);
    expect(counterpartyNameKey("another-pepper-0123456789abcdef0123", "Mukasa")).not.toBe(counterpartyNameKey(PEPPER, "Mukasa"));
  });
  it("foldName folds Unicode compatibility forms and case", () => {
    expect(foldName("ＭＵＫＡＳＡ")).toBe("mukasa");
    expect(foldName("Nakato-Grace")).toBe("nakato grace");
  });
});
