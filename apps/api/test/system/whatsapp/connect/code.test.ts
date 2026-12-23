import { describe, expect, it } from "vitest";
import { formatCode, newCode, parseCode, sha256, waMeUrl } from "../../../../src/system/whatsapp/connect/code.ts";

/** XXXX-XXXX in the Crockford alphabet, as the browser shows a code. */
const SHOWN = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

describe("newCode", () => {
  it("makes 8 Crockford characters with a digit and a letter, shown as XXXX-XXXX", () => {
    for (let i = 0; i < 2000; i++) {
      const c = newCode();
      expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
      expect(c).toMatch(/[0-9]/);
      expect(c).toMatch(/[A-Z]/);
      expect(formatCode(c)).toMatch(SHOWN);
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
    "Connect 7KQ2-M9XA",
    "connect: 7kq2m9xa",
    "Kitabo connect code 7KQ2 M9XA",
    "CONNECT7KQ2-M9XA",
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
    "Connect",
    "Kitabo sign-in code 7KQ2-M9XA", // the ADR-0022 wording is gone
    "x".repeat(65),
  ])("ignores %j", (text) => {
    expect(parseCode(text)).toBeNull();
  });
});

describe("sha256", () => {
  it("hashes to 32 bytes, the same for the same code and different for another", () => {
    expect(sha256("code", "7KQ2M9XA")).toHaveLength(32);
    expect(sha256("code", "7KQ2M9XA").equals(sha256("code", "7KQ2M9XA"))).toBe(true);
    expect(sha256("code", "7KQ2M9XA").equals(sha256("code", "7KQ2M9XB"))).toBe(false);
  });
});

describe("waMeUrl", () => {
  it("opens the bot's number with Connect XXXX-XXXX typed in (ADR-0023 §2)", () => {
    const u = new URL(waMeUrl("256700000123", "7KQ2M9XA"));
    expect(u.origin + u.pathname).toBe("https://wa.me/256700000123");
    expect(u.searchParams.get("text")).toBe("Connect 7KQ2-M9XA");
  });
});
