// Statement amount text → bigint minor units (invariant 3). UGX has exponent 0 (V36).
import { describe, expect, it } from "vitest";
import { parseStatementAmount, signDisagrees } from "../src/extractors/normalise.ts";

const UGX = 0;

describe("parseStatementAmount", () => {
  const ok: Array<[string, bigint, "in" | "out" | null]> = [
    ["UGX 25,000", 25_000n, null],
    ["25,000.00", 25_000n, null],
    ["25000", 25_000n, null],
    ["Shs. 25,000", 25_000n, null],
    ["25,000/=", 25_000n, null],
    ["-25,000", 25_000n, "out"],
    ["−25,000", 25_000n, "out"],
    ["+25,000", 25_000n, "in"],
    ["UGX -25,000", 25_000n, "out"],
    ["(25,000)", 25_000n, "out"],
    ["25,000 CR", 25_000n, "in"],
    ["25,000 DR", 25_000n, "out"],
    ["UGX 1,250,000.00 Cr", 1_250_000n, "in"],
  ];
  it.each(ok)("%s", (text, minor, sign) => {
    expect(parseStatementAmount(text, UGX)).toEqual({ ok: true, minor, sign });
  });

  it("rejects garbage and ambiguous text", () => {
    for (const text of ["", "abc", "UGX", "25,00", "25.000", "twenty", "25,000 1", "0"]) {
      expect(parseStatementAmount(text, UGX).ok).toBe(false);
    }
  });

  it("rejects two signs that disagree", () => {
    expect(parseStatementAmount("-25,000 CR", UGX)).toEqual({ ok: false, reason: "conflicting_sign" });
  });

  it("flags a sign that disagrees with the model's direction", () => {
    const r = parseStatementAmount("-25,000", UGX);
    if (!r.ok) throw new Error("expected ok");
    expect(signDisagrees(r.sign, "in")).toBe(true);
    expect(signDisagrees(r.sign, "out")).toBe(false);
    expect(signDisagrees(null, "in")).toBe(false);
  });
});
