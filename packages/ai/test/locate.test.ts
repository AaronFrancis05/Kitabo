// Code locates the model's excerpts (B13 step 5).
import { ugMsisdn } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { ExcerptLocator, locateExcerpt, spanOf } from "../src/extractors/locate.ts";
import { tokenisePhones } from "../src/phone-tokens.ts";

const at = (text: string, excerpt: string) => {
  const { map } = tokenisePhones(text, ugMsisdn);
  const loc = locateExcerpt(text, excerpt, ugMsisdn, map);
  return loc && text.slice(loc.char_start, loc.char_end);
};

describe("locateExcerpt", () => {
  it("finds an exact excerpt and returns its span", () => {
    const text = "paid Mukasa 300k for sugar yesterday";
    const loc = locateExcerpt(text, "300k", ugMsisdn, new Map());
    expect(loc).toEqual({ char_start: 12, char_end: 16 });
  });

  it("tolerates different whitespace, and trims the excerpt", () => {
    expect(at("sold  3 crates\n45,000/=", " sold 3 crates 45,000/= ")).toBe("sold  3 crates\n45,000/=");
  });

  it("is otherwise exact: case and punctuation matter", () => {
    expect(at("paid Mukasa 300k", "Paid Mukasa 300k")).toBeNull();
    expect(at("paid Mukasa 300,000", "300000")).toBeNull();
  });

  it("returns null for a missing or empty excerpt", () => {
    expect(at("paid Mukasa 300k", "paid Kato 300k")).toBeNull();
    expect(at("paid Mukasa 300k", "   ")).toBeNull();
  });

  it("maps a phone token back to the number as written in the original", () => {
    const text = "sent 50k to 0772 123 456 for rent";
    const { text: tokenised } = tokenisePhones(text, ugMsisdn);
    expect(tokenised).toBe("sent 50k to «P1» for rent");
    expect(at(text, "sent 50k to «P1» for rent")).toBe(text);
  });

  it("a token must stand for the number at that place", () => {
    const text = "from 0772123456, paid 0701999888 20k";
    // «P1» is 0772…, «P2» is 0701…: the excerpt claims «P1» paid, which isn't in the text.
    expect(at(text, "paid «P2» 20k")).toBe("paid 0701999888 20k");
    expect(at(text, "paid «P1» 20k")).toBeNull();
  });

  it("an unknown token is not found", () => {
    expect(at("paid 0772123456 20k", "paid «P9» 20k")).toBeNull();
  });

  it("guillemets the tokeniser escaped still match", () => {
    expect(at("note «P1» 5k", "note <<P1>> 5k")).toBe("note «P1» 5k");
  });

  it("matches whole numbers and words only", () => {
    expect(at("sold 45,000/= and paid 5,000", "5,000")).toBe("5,000");
    expect(locateExcerpt("sold 45,000/= and paid 5,000", "5,000", ugMsisdn, new Map())?.char_start).toBe(23);
    expect(at("bought 300kg rice", "300k")).toBeNull();
    expect(at("paid 1.5m", "5m")).toBeNull();
    expect(at("got 45,000/=, nice", "45,000/=")).toBe("45,000/=");
    expect(at("paid 300k.", "300k")).toBe("300k");
  });

  it("regex characters in the excerpt are literal", () => {
    expect(at("paid (cash) 5k + 2k tip", "(cash) 5k + 2k")).toBe("(cash) 5k + 2k");
  });
});

describe("ExcerptLocator repeats", () => {
  const text = "sold 2 crates 10k, sold 2 crates 10k yesterday";
  it("repeated excerpts of one kind take the next unused occurrence", () => {
    const l = new ExcerptLocator(text, ugMsisdn, new Map());
    const a = l.locate("10k", "amount");
    const b = l.locate("10k", "amount");
    expect(a?.char_start).toBe(14);
    expect(b?.char_start).toBe(33);
  });

  it("when every occurrence is used, the first is reused (a shared 'yesterday')", () => {
    const l = new ExcerptLocator(text, ugMsisdn, new Map());
    expect(l.locate("yesterday", "occurred")).toEqual(l.locate("yesterday", "occurred"));
  });

  it("kinds don't share the used set", () => {
    const l = new ExcerptLocator(text, ugMsisdn, new Map());
    l.locate("10k", "amount");
    expect(l.locate("10k", "description")?.char_start).toBe(14);
  });
});

describe("spanOf", () => {
  it("covers every located excerpt, skipping nulls", () => {
    expect(spanOf([{ char_start: 5, char_end: 9 }, null, { char_start: 0, char_end: 4 }])).toEqual({ char_start: 0, char_end: 9 });
    expect(spanOf([null])).toBeNull();
  });
});
