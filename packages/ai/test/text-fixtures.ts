// Shared setup for the text extractor tests (B13). Every message here is invented.
import type { Caps } from "../src/caps.ts";
import type { ExtractTextDeps } from "../src/extractors/extract-text.ts";
import type { TextMessageV2Output as TextMessageOutput, TextTransactionV2Output as TextTransactionOutput } from "../src/extractors/text-message-schema.ts";
import { FakeLLM, fakeOk, type FakeStep } from "../src/fake-llm.ts";
import { ROUTES } from "../src/providers.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

export const BIZ = "00000000-0000-4000-8000-000000000001";
export const BIZ_2 = "00000000-0000-4000-8000-000000000002";
export const TODAY = "2026-12-15";
export const CTX = { businessId: BIZ, businessDate: TODAY, currency: "UGX", sourceId: null, job: { queue: "ai_extract", msgId: 7 } };
const CAPS: Caps = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n };
export const { first, retry } = ROUTES.anthropic;

export function setup(script: FakeStep[], extra: Partial<ExtractTextDeps> = {}) {
  const llm = new FakeLLM(script, "anthropic");
  const usage = new MemoryUsageStore();
  const deps: ExtractTextDeps = {
    llm, usage, caps: CAPS, log: memoryLog(), now: () => Date.parse("2026-12-15T09:00:00Z"), rand: () => 0.5, randomBytes: (n) => new Uint8Array(n), ...extra,
  };
  return { llm, usage, deps };
}

export function txn(patch: Partial<TextTransactionOutput> = {}): TextTransactionOutput {
  return {
    amount_text: "300k",
    amount_number: "300000",
    direction: "out",
    occurred_text: null,
    occurred_date: null,
    counterparty_name: "Mukasa",
    phone_token: null,
    description: "paid Mukasa 300k for sugar",
    ...patch,
  };
}

export function output(patch: Partial<TextMessageOutput> = {}): TextMessageOutput {
  return { intent: "record_transaction", language: "en", transactions: [txn()], flags: { instructions_seen: false }, ...patch };
}

export const ok = (out: TextMessageOutput, model = first.model) => fakeOk(model, out);
