import { describe, expect, it } from "vitest";
import { costMicroUsd, maxTier, PRICES, type PriceTable, type Usage } from "../src/cost.ts";

const AT = new Date("2026-12-15T09:00:00Z");
const u = (inputTokens: number, outputTokens: number, cacheReadInputTokens = 0, cacheCreationInputTokens = 0): Usage => ({
  inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens,
});

// Seeded PRNG so a failure reproduces.
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("costMicroUsd", () => {
  it("reproduces the aip §9.2 receipt line: 60 Haiku calls of 5,000 + 1,500 cached / 900 ≈ USD 0.058", () => {
    const one = costMicroUsd("claude-haiku-5-5", u(5000, 900, 1500), AT);
    expect(one).toEqual({ costMicroUsd: 965n, priceKnown: true });
    expect(one.costMicroUsd * 60n).toBe(57_900n);
  });

  it("prices Sonnet 5.5 cache reads at 0.05× and writes at 1.25×", () => {
    expect(costMicroUsd("claude-sonnet-5-5", u(0, 0, 1_000_000, 0), AT).costMicroUsd).toBe(100_000n);
    expect(costMicroUsd("claude-sonnet-5-5", u(0, 0, 0, 1_000_000), AT).costMicroUsd).toBe(2_500_000n);
  });

  it("uses Haiku's > 100K tier when total input, cached included, is over 100K (Q31)", () => {
    expect(costMicroUsd("claude-haiku-5-5", u(100_000, 0), AT).costMicroUsd).toBe(10_000n);
    // 60K uncached + 40,001 cached = 100,001 total → upper tier for every token.
    expect(costMicroUsd("claude-haiku-5-5", u(60_000, 0, 40_001), AT).costMicroUsd).toBe(30_000n + 2_000n);
  });

  it("prices Groq cached input at 50% with no write premium", () => {
    expect(costMicroUsd("openai/gpt-oss-20b", u(1_000_000, 1_000_000, 1_000_000), AT).costMicroUsd).toBe(
      170_000n + 360_000n + 85_000n,
    );
    expect(costMicroUsd("openai/gpt-oss-120b", u(1_000_000, 1_000_000), AT).costMicroUsd).toBe(330_000n + 710_000n);
  });

  it("rounds half-up once per row", () => {
    // Haiku input 100,000 µUSD/MTok: 5 tokens = 0.5 µUSD → 1; 4 tokens = 0.4 → 0.
    expect(costMicroUsd("claude-haiku-5-5", u(5, 0), AT).costMicroUsd).toBe(1n);
    expect(costMicroUsd("claude-haiku-5-5", u(4, 0), AT).costMicroUsd).toBe(0n);
    // Rounding the sum, not each part: 4 input (0.4) + 1 output (0.5) = 0.9 → 1.
    expect(costMicroUsd("claude-haiku-5-5", u(4, 1), AT).costMicroUsd).toBe(1n);
  });

  it("prices an unknown model at the table's maximum and says so", () => {
    const max = maxTier(PRICES);
    expect(max).toMatchObject({ input: 2_000_000, output: 10_000_000, cache_read: 165_000, cache_write: 2_500_000 });
    expect(costMicroUsd("claude-sonnet-9", u(1_000_000, 0), AT)).toEqual({ costMicroUsd: 2_000_000n, priceKnown: false });
  });

  it("treats a model as unknown before its effective_from date", () => {
    const early = new Date("2026-12-13T12:00:00Z");
    expect(costMicroUsd("openai/gpt-oss-20b", u(1_000_000, 0), early).priceKnown).toBe(false);
  });

  it("picks the latest entry on or before the day", () => {
    const table: PriceTable = {
      m: [
        { effective_from: "2026-01-01", source: "t", tiers: [{ max_total_input_tokens: null, input: 1_000_000, output: 0, cache_read: 0, cache_write: 0 }] },
        { effective_from: "2026-06-01", source: "t", tiers: [{ max_total_input_tokens: null, input: 2_000_000, output: 0, cache_read: 0, cache_write: 0 }] },
      ],
    };
    expect(costMicroUsd("m", u(1_000_000, 0), new Date("2026-05-31T23:59:59Z"), table).costMicroUsd).toBe(1_000_000n);
    expect(costMicroUsd("m", u(1_000_000, 0), new Date("2026-06-01T00:00:00Z"), table).costMicroUsd).toBe(2_000_000n);
  });

  it("rejects negative or fractional token counts", () => {
    expect(() => costMicroUsd("claude-haiku-5-5", u(-1, 0), AT)).toThrow(RangeError);
    expect(() => costMicroUsd("claude-haiku-5-5", u(1.5, 0), AT)).toThrow(RangeError);
  });

  it("matches a BigInt reference on 2,000 random usages per model (property)", () => {
    const rand = mulberry32(20261215);
    const int = (max: number) => Math.floor(rand() * max);
    for (const [model, entries] of Object.entries(PRICES)) {
      const entry = entries[entries.length - 1]!;
      for (let i = 0; i < 2000; i++) {
        const usage = u(int(200_000), int(130_000), int(150_000), int(50_000));
        const total = usage.inputTokens + usage.cacheReadInputTokens + usage.cacheCreationInputTokens;
        const tier = entry.tiers.find((t) => t.max_total_input_tokens === null || total <= t.max_total_input_tokens)!;
        const num =
          BigInt(usage.inputTokens) * BigInt(tier.input) + BigInt(usage.outputTokens) * BigInt(tier.output) +
          BigInt(usage.cacheReadInputTokens) * BigInt(tier.cache_read) +
          BigInt(usage.cacheCreationInputTokens) * BigInt(tier.cache_write);
        const q = num / 1_000_000n;
        const ref = (num % 1_000_000n) * 2n >= 1_000_000n ? q + 1n : q;
        expect(costMicroUsd(model, usage, AT).costMicroUsd).toBe(ref);
      }
    }
  });
});
