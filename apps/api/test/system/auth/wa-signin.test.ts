import { describe, expect, it } from "vitest";
import { WaSigninCode, WaSigninSecret } from "@kitabo/contracts";
import {
  REPLY_MAX,
  failReply,
  formatCode,
  linkReply,
  linkUrl,
  newCode,
  newSecret,
  parseCode,
  sha256,
  waMeUrl,
} from "../../../src/system/auth/wa-signin.ts";

describe("newCode", () => {
  it("makes 8 Crockford characters with a digit and a letter, matching the contract once formatted", () => {
    for (let i = 0; i < 2000; i++) {
      const c = newCode();
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
      expect(c).toMatch(/[0-9]/);
      expect(c).toMatch(/[A-Z]/);
      expect(WaSigninCode.safeParse(formatCode(c)).success).toBe(true);
    }
  });

  it("uses all 32 symbols in every position (no bias from the byte mapping)", () => {
    const seen = Array.from({ length: 8 }, () => new Set<string>());
    for (let i = 0; i < 5000; i++) [...newCode()].forEach((ch, p) => seen[p]!.add(ch));
    for (const s of seen) expect(s.size).toBe(32);
  });

  it("draws again when a candidate lacks a digit or a letter", () => {
    const draws = [new Uint8Array(8).fill(10), new Uint8Array(8).fill(1), Uint8Array.from([1, 10, 1, 10, 1, 10, 1, 10])];
    let n = 0;
    expect(newCode(() => draws[n++]!)).toBe("1A1A1A1A");
    expect(n).toBe(3);
  });

  it("almost never repeats", () => {
    const codes = new Set(Array.from({ length: 10000 }, () => newCode()));
    expect(codes.size).toBeGreaterThan(9995);
  });
});

describe("parseCode", () => {
  const code = "7KQ2M9XA";

  it.each([
    "7KQ2-M9XA",
    "7kq2-m9xa",
    " 7KQ2 M9XA ",
    "7KQ2 - M9XA",
    "Kitabo sign-in code 7KQ2-M9XA",
    "kitabo sign in code: 7kq2m9xa",
    "KITABO SIGNIN 7KQ2 M9XA",
  ])("reads %j", (text) => {
    expect(parseCode(text)).toBe(code);
  });

  it("reads I and L as 1 and O as 0", () => {
    expect(parseCode("7KQI-M9XO")).toBe("7KQ1M9X0");
    expect(parseCode("7KQL-M9XA")).toBe("7KQ1M9XA");
  });

  it("round-trips what the wa.me link types in", () => {
    for (let i = 0; i < 200; i++) {
      const c = newCode();
      const typed = decodeURIComponent(new URL(waMeUrl("256700000123", c)).searchParams.get("text") ?? "");
      expect(parseCode(typed)).toBe(c);
    }
  });

  it.each([
    "HELP DESK", // no digit
    "RECEIPTS", // no separator
    "7KQ2M9XA", // a bare code needs its separator
    "1234 5678", // no letter
    "sold 7KQ2-M9XA", // not the whole message
    "7KQ2-M9XA thanks",
    "7KQ2-M9X", // too short
    "7KQ2-M9XAB",
    "7KQ2-M9XU", // U is not in the alphabet
    "",
    "Kitabo sign-in code",
    "x".repeat(65),
  ])("ignores %j", (text) => {
    expect(parseCode(text)).toBeNull();
  });
});

describe("secrets and hashes", () => {
  it("makes 43-character base64url secrets that the contract accepts", () => {
    const s = newSecret();
    expect(WaSigninSecret.safeParse(s).success).toBe(true);
    expect(newSecret()).not.toBe(s);
  });

  it("hashes to 32 bytes, separated by purpose", () => {
    expect(sha256("code", "x")).toHaveLength(32);
    expect(sha256("code", "x").equals(sha256("code", "x"))).toBe(true);
    expect(sha256("code", "x").equals(sha256("secret", "x"))).toBe(false);
    expect(sha256("link", "x").equals(sha256("secret", "x"))).toBe(false);
  });
});

describe("URLs and replies", () => {
  it("puts the link token in the fragment, which servers never see", () => {
    const u = new URL(linkUrl("https://app.kitabo.example", "tok_en-123"));
    expect(u.origin).toBe("https://app.kitabo.example");
    expect(u.pathname).toBe("/auth/wa");
    expect(u.search).toBe("");
    expect(u.hash).toBe("#t=tok_en-123");
  });

  it("builds a wa.me link to the bot's number", () => {
    const u = new URL(waMeUrl("256700000123", "7KQ2M9XA"));
    expect(u.origin + u.pathname).toBe("https://wa.me/256700000123");
    expect(u.searchParams.get("text")).toBe("Kitabo sign-in code 7KQ2-M9XA");
  });

  it(`keeps both replies under ${REPLY_MAX} characters, even with a long origin`, () => {
    const long = linkReply(linkUrl(`https://${"a".repeat(200)}.example`, newSecret()));
    expect([...long].length).toBeLessThan(REPLY_MAX);
    expect([...failReply].length).toBeLessThan(REPLY_MAX);
    expect(long).toContain("5 minutes");
  });

  it("gives one failure text that names no reason", () => {
    expect(failReply).not.toMatch(/member|account|number|unknown|not found/i);
  });
});
