// text_llm normalise path with a scripted model (B13 step 6). No network.
import { describe, expect, it } from "vitest";
import { textLlm } from "../src/extractors/text-llm.ts";
import type { TextMessageOutput } from "../src/extractors/text-message-schema.ts";
import { CTX, ok, output, setup, txn } from "./text-fixtures.ts";

async function one(message: string, out: TextMessageOutput, ctx = CTX) {
  const t = setup([ok(out)]);
  const r = await textLlm(message, ctx, t.deps);
  return { r, c: r.candidates[0], t };
}

describe("textLlm: a clean message", () => {
  it("gives one located, versioned candidate with the amount parsed by code and no review", async () => {
    const msg = "paid Mukasa 300k for sugar";
    const { r, c, t } = await one(msg, output());
    expect(r).toMatchObject({ status: "ok", intent: "record_transaction", language: "en", extractor_version: "text_llm@1.0.0", prompt_version: "text_message@1" });
    expect(c).toMatchObject({
      amount_text: "300k",
      amount_minor: 300_000n,
      model_amount_minor: "300000",
      direction: "out",
      business_date: "2026-12-15",
      time_known: false,
      counterparty: { name: "Mukasa", phone_token: null },
      extractor_version: "text_llm@1.0.0",
      prompt_version: "text_message@1",
      needs_review: false,
      review_reasons: [],
    });
    expect(msg.slice(c!.locator!.char_start, c!.locator!.char_end)).toBe(msg);
    expect(t.usage.rows).toHaveLength(1);
  });

  it("resolves 'yesterday' to the model's date, inside the bounds", async () => {
    const msg = "paid Mukasa 300k for sugar yesterday";
    const { c } = await one(msg, output({ transactions: [txn({ occurred_text: "yesterday", occurred_date: "2026-12-14" })] }));
    expect(c?.business_date).toBe("2026-12-14");
    expect(c?.review_reasons).toEqual([]);
    expect(c?.locator).toEqual({ char_start: 0, char_end: msg.length });
  });

  it("two transactions in one message get their own amounts and spans", async () => {
    const msg = "sold 3 crates 45,000/= and paid driver 5,000";
    const { r } = await one(msg, output({
      transactions: [
        txn({ amount_text: "45,000/=", amount_minor: "45000", direction: "in", counterparty_name: null, description: "sold 3 crates 45,000/=" }),
        txn({ amount_text: "5,000", amount_minor: "5000", counterparty_name: null, description: "paid driver 5,000" }),
      ],
    }));
    expect(r.candidates.map((c) => [c.amount_minor, c.direction, c.needs_review])).toEqual([[45_000n, "in", false], [5_000n, "out", false]]);
    expect(r.candidates[1]?.locator?.char_start).toBe(msg.indexOf("paid driver"));
  });
});

describe("textLlm: review reasons (invariant 7)", () => {
  it("amount_disagrees: code's parse wins, the model's reading is kept as a signal", async () => {
    const { c } = await one("paid Mukasa 300k for sugar", output({ transactions: [txn({ amount_minor: "30000" })] }));
    expect(c?.amount_minor).toBe(300_000n);
    expect(c?.model_amount_minor).toBe("30000");
    expect(c?.review_reasons).toEqual(["amount_disagrees"]);
  });

  it("amount_not_code_checked: a word-only amount (Q36)", async () => {
    const msg = "nsasudde Mukasa emitwalo esatu";
    const { c } = await one(msg, output({ language: "lg", transactions: [txn({ amount_text: "emitwalo esatu", amount_minor: "30000", description: msg })] }));
    expect(c?.amount_minor).toBeNull();
    expect(c?.model_amount_minor).toBe("30000");
    expect(c?.review_reasons).toEqual(["amount_not_code_checked"]);
  });

  it("amount_unparsed: numerals code can't read", async () => {
    const msg = "paid Mukasa 25.000 for sugar";
    const { c } = await one(msg, output({ transactions: [txn({ amount_text: "25.000", amount_minor: "25000", description: msg })] }));
    expect(c?.amount_minor).toBeNull();
    expect(c?.review_reasons).toEqual(["amount_unparsed"]);
  });

  it("excerpt_not_found: an amount the message doesn't contain", async () => {
    const { c } = await one("paid Mukasa 300k for sugar", output({ transactions: [txn({ amount_text: "3,000,000", amount_minor: "3000000" })] }));
    expect(c?.review_reasons).toEqual(["excerpt_not_found"]);
  });

  it("excerpt_not_found: a paraphrased description; the locator still covers what was found", async () => {
    const msg = "paid Mukasa 300k for sugar";
    const { c } = await one(msg, output({ transactions: [txn({ description: "Payment to Mukasa for sugar" })] }));
    expect(c?.review_reasons).toEqual(["excerpt_not_found"]);
    expect(c?.locator).toEqual({ char_start: 12, char_end: 16 });
  });

  it.each([
    ["date_in_future", "2026-12-17"],
    ["date_older_than_90d", "2026-09-15"],
    ["date_invalid", "2026-02-30"],
  ])("%s keeps the date it was given (or today if invalid) and flags it", async (reason, date) => {
    const msg = "paid Mukasa 300k for sugar on the day";
    const { c } = await one(msg, output({ transactions: [txn({ occurred_text: "on the day", occurred_date: date })] }));
    expect(c?.review_reasons).toEqual([reason]);
    expect(c?.business_date).toBe(reason === "date_invalid" ? "2026-12-15" : date);
  });

  it("the date bounds are inclusive: +1 day and -90 days pass", async () => {
    for (const date of ["2026-12-16", "2026-09-16"]) {
      const { c } = await one("paid Mukasa 300k for sugar tomorrow", output({ transactions: [txn({ occurred_text: "tomorrow", occurred_date: date })] }));
      expect(c?.review_reasons).toEqual([]);
    }
  });

  it("date_invalid: date words the model couldn't resolve", async () => {
    const { c } = await one("paid Mukasa 300k for sugar last time", output({ transactions: [txn({ occurred_text: "last time", occurred_date: null })] }));
    expect(c?.review_reasons).toEqual(["date_invalid"]);
    expect(c?.business_date).toBe("2026-12-15");
  });

  it("no date words: today, and a stray model date is ignored", async () => {
    const { c } = await one("paid Mukasa 300k for sugar", output({ transactions: [txn({ occurred_date: "2020-01-01" })] }));
    expect(c?.business_date).toBe("2026-12-15");
    expect(c?.review_reasons).toEqual([]);
  });

  it("phone tokens resolve from our map; an unknown one is dropped and flagged", async () => {
    const msg = "sent 50k to 0772123456 for rent";
    const good = await one(msg, output({ transactions: [txn({ amount_text: "50k", amount_minor: "50000", phone_token: "«P1»", counterparty_name: null, description: "sent 50k to «P1» for rent" })] }));
    expect(good.c?.counterparty.phone_token).toBe("«P1»");
    expect(good.c?.review_reasons).toEqual([]);
    expect(good.r.phoneTokens.get("«P1»")).toBe("+256772123456");
    expect(good.c?.locator).toEqual({ char_start: 0, char_end: msg.length });

    const bad = await one(msg, output({ transactions: [txn({ amount_text: "50k", amount_minor: "50000", phone_token: "«P4»", description: "sent 50k" })] }));
    expect(bad.c?.counterparty.phone_token).toBeNull();
    expect(bad.c?.review_reasons).toEqual(["unknown_phone_token"]);
  });

  it("instructions_seen sends every candidate to review", async () => {
    const { r, c } = await one("paid Mukasa 300k for sugar", output({ flags: { instructions_seen: true } }));
    expect(r.flags.instructions_seen).toBe(true);
    expect(c?.review_reasons).toEqual(["instructions_seen"]);
  });

  it("more than 10 transactions: keep 10, status partial, all to review", async () => {
    const msg = Array.from({ length: 11 }, (_, i) => `sold item ${i + 1} 1k`).join(", ");
    const txns = Array.from({ length: 11 }, (_, i) => txn({ amount_text: "1k", amount_minor: "1000", direction: "in", description: `sold item ${i + 1} 1k` }));
    const { r } = await one(msg, output({ transactions: txns }));
    expect(r.status).toBe("partial");
    expect(r.candidates).toHaveLength(10);
    expect(r.candidates.every((c) => c.review_reasons.includes("too_many_transactions"))).toBe(true);
  });

  it("never reads the clock: the business date comes from ctx", async () => {
    const { c } = await one("paid Mukasa 300k for sugar", output(), { ...CTX, businessDate: "2027-03-01" });
    expect(c?.business_date).toBe("2027-03-01");
  });

  it("a bad business date in ctx throws before any call", async () => {
    const t = setup([]);
    await expect(textLlm("paid 5k", { ...CTX, businessDate: "15/12/2026" }, t.deps)).rejects.toThrow(RangeError);
    expect(t.llm.requests).toHaveLength(0);
  });
});
