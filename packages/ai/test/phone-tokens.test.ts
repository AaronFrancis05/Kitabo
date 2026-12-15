// Phone tokens (aip §5.4, ADR-0012 §5, invariant 12), with the real country-pack pattern.
import { ugMsisdn } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { isPhoneToken, PhoneTokeniser, tokenisePhones } from "../src/phone-tokens.ts";

describe("tokenisePhones", () => {
  it("replaces each ADR-0012 format and maps it to E.164", () => {
    const cases: Array<[string, string]> = [
      ["0772 123456", "+256772123456"],
      ["+256 772 123 456", "+256772123456"],
      ["256772123456", "+256772123456"],
      ["0772-123-456", "+256772123456"],
      ["0752 987654", "+256752987654"], // Airtel 075…
    ];
    for (const [raw, e164] of cases) {
      const r = tokenisePhones(`Sent to ${raw} ok`, ugMsisdn);
      expect(r.text).toBe("Sent to «P1» ok");
      expect([...r.map]).toEqual([["«P1»", e164]]);
    }
  });

  it("gives one token per distinct number, whatever its format", () => {
    const r = tokenisePhones("0772 123456 paid; +256772123456 again; 0752987654 new", ugMsisdn);
    expect(r.text).toBe("«P1» paid; «P1» again; «P2» new");
    expect(r.map.size).toBe(2);
  });

  it("leaves amounts, dates and 11+ digit transaction ids alone", () => {
    const text = "UGX 250,000 on 03/12/2026 14:05 ref 07721234567890 id 125677212345678 bal 1,256,772";
    const r = tokenisePhones(text, ugMsisdn);
    expect(r.text).toBe(text);
    expect(r.map.size).toBe(0);
  });

  it("keeps tokens stable across pages of one document", () => {
    const t = new PhoneTokeniser(ugMsisdn);
    expect(t.tokenise("page 1: 0772123456")).toBe("page 1: «P1»");
    expect(t.tokenise("page 2: 0701111111 and 0772 123 456")).toBe("page 2: «P2» and «P1»");
    expect(t.map.size).toBe(2);
  });

  it("neutralises guillemets in the document so a token can't be forged", () => {
    const r = tokenisePhones("pay «P1» now, 0772123456", ugMsisdn);
    expect(r.text).toBe("pay <<P1>> now, «P1»");
    expect([...r.map]).toEqual([["«P1»", "+256772123456"]]);
  });

  it("isPhoneToken accepts only «Pn»", () => {
    expect(isPhoneToken("«P12»")).toBe(true);
    for (const s of ["«P0»", "P1", "«P1» ", "0772123456"]) expect(isPhoneToken(s)).toBe(false);
  });

  it("rejects a bad country code", () => {
    expect(() => tokenisePhones("x", { country_code: "+256", pattern: "x" })).toThrow(RangeError);
  });
});
