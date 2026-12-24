// Cost of one attempt, in integer micro-USD (invariant 3, D7). Prices are dated data in
// pricing.json. Σ(tokens × micro-USD per MTok) is summed in bigint and rounded half-up once.
import pricingFile from "../pricing.json" with { type: "json" };

export interface Usage {
  /** Uncached input tokens. */
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

export interface PriceTier {
  /** The tier applies while total input (uncached + cache read + cache write) is at most this; null = no limit. */
  max_total_input_tokens: number | null;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export interface PriceEntry {
  effective_from: string;
  source: string;
  /** What a batch pays, in percent of these prices. Absent: no batch price, so a batch counts in full. */
  batch_percent?: number;
  tiers: PriceTier[];
}

export type PriceTable = Readonly<Record<string, readonly PriceEntry[]>>;

export const PRICES: PriceTable = pricingFile.models;

const MTOK = 1_000_000n;

export interface CostResult {
  costMicroUsd: bigint;
  /** False when the model had no price on that date and the highest price in the table was used. */
  priceKnown: boolean;
}

function checkUsage(u: Usage): void {
  for (const [k, v] of Object.entries(u)) {
    if (!Number.isSafeInteger(v) || v < 0) throw new RangeError(`usage.${k} must be a non-negative integer`);
  }
}

function entryAt(entries: readonly PriceEntry[] | undefined, day: string): PriceEntry | undefined {
  let best: PriceEntry | undefined;
  for (const e of entries ?? []) {
    if (e.effective_from <= day && (!best || e.effective_from > best.effective_from)) best = e;
  }
  return best;
}

function tierFor(entry: PriceEntry, totalInput: number): PriceTier {
  for (const t of entry.tiers) {
    if (t.max_total_input_tokens === null || totalInput <= t.max_total_input_tokens) return t;
  }
  throw new RangeError("price entry has no open-ended tier");
}

/** The highest price per field across every tier and model: used for an unknown model so we over-count. */
export function maxTier(table: PriceTable): PriceTier {
  const max: PriceTier = { max_total_input_tokens: null, input: 0, output: 0, cache_read: 0, cache_write: 0 };
  for (const entries of Object.values(table)) {
    for (const e of entries) {
      for (const t of e.tiers) {
        max.input = Math.max(max.input, t.input);
        max.output = Math.max(max.output, t.output);
        max.cache_read = Math.max(max.cache_read, t.cache_read);
        max.cache_write = Math.max(max.cache_write, t.cache_write);
      }
    }
  }
  return max;
}

/**
 * Cost of one attempt. `at` picks the dated price (UTC day; callers pass their injected clock).
 * An unknown model is priced at the table's maximum, so spend is over-counted, never under-counted.
 * `batch`: the answer came from the Message Batches API (V08).
 */
export function costMicroUsd(model: string, usage: Usage, at: Date, table: PriceTable = PRICES, { batch = false }: { batch?: boolean } = {}): CostResult {
  checkUsage(usage);
  const day = at.toISOString().slice(0, 10);
  const entry = entryAt(table[model], day);
  const totalInput = usage.inputTokens + usage.cacheReadInputTokens + usage.cacheCreationInputTokens;
  const tier = entry ? tierFor(entry, totalInput) : maxTier(table);
  const numerator =
    BigInt(usage.inputTokens) * BigInt(tier.input) +
    BigInt(usage.outputTokens) * BigInt(tier.output) +
    BigInt(usage.cacheReadInputTokens) * BigInt(tier.cache_read) +
    BigInt(usage.cacheCreationInputTokens) * BigInt(tier.cache_write);
  const percent = BigInt(batch ? (entry?.batch_percent ?? 100) : 100);
  return { costMicroUsd: (numerator * percent + MTOK * 50n) / (MTOK * 100n), priceKnown: entry !== undefined };
}
