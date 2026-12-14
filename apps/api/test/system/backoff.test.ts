import { describe, expect, it } from "vitest";
import { backoffSeconds, MAX_READS, onFailure } from "../../src/system/jobs/backoff.ts";

describe("backoff (ADR-0003 §7)", () => {
  it("is 30 s after the 1st failed read and 120 s after the 2nd", () => {
    expect(backoffSeconds(1)).toBe(30);
    expect(backoffSeconds(2)).toBe(120);
  });

  it("refuses reads outside 1..2", () => {
    for (const n of [0, 3, 1.5, Number.NaN]) expect(() => backoffSeconds(n)).toThrow(RangeError);
  });

  it("dead-letters on the 3rd failed read and after", () => {
    expect(MAX_READS).toBe(3);
    expect(onFailure(1)).toEqual({ kind: "retry", delayS: 30 });
    expect(onFailure(2)).toEqual({ kind: "retry", delayS: 120 });
    expect(onFailure(3)).toEqual({ kind: "dead" });
    expect(onFailure(4)).toEqual({ kind: "dead" });
  });
});
