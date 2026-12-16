// The invented case set (B13 step 8), run through extractText with scripted model outputs.
// Real owner phrasing is B17's job; these pin the code paths, not the model.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractText } from "../src/extractors/extract-text.ts";
import type { TextMessageV2Output as TextMessageOutput, TextTransactionV2Output as TextTransactionOutput } from "../src/extractors/text-message-schema.ts";
import { fakeStop } from "../src/fake-llm.ts";
import { CTX, first, ok, setup } from "./text-fixtures.ts";

interface Case {
  id: string;
  message: string;
  repeat?: number;
  model: "refused" | null | (Partial<Omit<TextMessageOutput, "transactions">> & { transactions: Partial<TextTransactionOutput>[] });
  expect: {
    status: string;
    intent?: string;
    instructions_seen?: boolean;
    candidates: { amount_minor: string | null; currency?: string | null; reasons: string[]; business_date?: string; phone_token?: string | null }[];
  };
}

const { cases } = JSON.parse(readFileSync(new URL("./fixtures/text/cases.json", import.meta.url), "utf8")) as { cases: Case[] };

const fill = (m: Exclude<Case["model"], "refused" | null>): TextMessageOutput => ({
  intent: m.intent ?? "record_transaction",
  language: m.language ?? "en",
  flags: m.flags ?? { instructions_seen: false },
  transactions: m.transactions.map((t) => ({
    amount_text: "", amount_number: "0", direction: "out", occurred_text: null, occurred_date: null, counterparty_name: null, phone_token: null, description: "", ...t,
  })),
});

describe("invented text cases (B13 step 8; SMS-patterns step 8)", () => {
  it("has about 30 cases with unique ids", () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  it.each(cases.map((c) => [c.id, c] as const))("%s", async (_id, c) => {
    const script = c.model === null ? [] : c.model === "refused" ? [fakeStop(first.model, "refusal", "refusal")] : [ok(fill(c.model))];
    const t = setup(script);
    const message = c.repeat ? c.message.repeat(c.repeat) : c.message;
    const r = await extractText(message, CTX, t.deps);

    expect(r.status).toBe(c.expect.status);
    if (c.expect.intent) expect(r.intent).toBe(c.expect.intent);
    if (c.expect.instructions_seen !== undefined) expect(r.flags.instructions_seen).toBe(c.expect.instructions_seen);
    expect(t.llm.requests).toHaveLength(c.model === null ? 0 : 1);
    expect(r.candidates).toHaveLength(c.expect.candidates.length);
    c.expect.candidates.forEach((want, i) => {
      const got = r.candidates[i]!;
      expect(got.amount_minor === null ? null : got.amount_minor.toString(), `${c.id}[${i}] amount`).toBe(want.amount_minor);
      expect(got.review_reasons, `${c.id}[${i}] reasons`).toEqual(want.reasons);
      expect(got.needs_review).toBe(want.reasons.length > 0);
      if (want.business_date) expect(got.business_date).toBe(want.business_date);
      if (want.currency !== undefined) expect(got.currency).toBe(want.currency);
      if (want.phone_token !== undefined) expect(got.counterparty.phone_token).toBe(want.phone_token);
      expect(got.extractor_version).toBe("text_llm@1.1.0");
      expect(got.prompt_version).toBe("text_message@2");
    });
  });
});
