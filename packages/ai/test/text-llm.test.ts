// text_llm normalise path with a scripted model (B13 step 6). No network.
import { describe, expect, it } from "vitest";
import { textLlm } from "../src/extractors/text-llm.ts";
import type { TextMessageV2Output as TextMessageOutput } from "../src/extractors/text-message-schema.ts";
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
    expect(r).toMatchObject({ status: "ok", intent: "record_transaction", language: "en", extractor_version: "text_llm@1.1.0", prompt_version: "text_message@2" });
    expect(c).toMatchObject({
      amount_text: "300k",
      amount_minor: 300_000n,
      model_amount_minor: "300000",
      direction: "out",
      business_date: "2026-12-15",
      time_known: false,
      counterparty: { name: "Mukasa", phone_token: null },
      extractor_version: "text_llm@1.1.0",
      prompt_version: "text_message@2",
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
        txn({ amount_text: "45,000/=", amount_number: "45000", direction: "in", counterparty_name: null, description: "sold 3 crates 45,000/=" }),
        txn({ amount_text: "5,000", amount_number: "5000", counterparty_name: null, description: "paid driver 5,000" }),
      ],
    }));
    expect(r.candidates.map((c) => [c.amount_minor, c.direction, c.needs_review])).toEqual([[45_000n, "in", false], [5_000n, "out", false]]);
    expect(r.candidates[1]?.locator?.char_start).toBe(msg.indexOf("paid driver"));
  });
});

describe("textLlm: review reasons (invariant 7)", () => {
  it("amount_disagrees: code's parse wins, the model's reading is kept as a signal", async () => {
    const { c } = await one("paid Mukasa 300k for sugar", output({ transactions: [txn({ amount_number: "30000" })] }));
    expect(c?.amount_minor).toBe(300_000n);
    expect(c?.model_amount_minor).toBe("30000");
    expect(c?.review_reasons).toEqual(["amount_disagrees"]);
  });

  it("amount_not_code_checked: a word-only amount (Q36)", async () => {
    const msg = "nsasudde Mukasa emitwalo esatu";
    const { c } = await one(msg, output({ language: "lg", transactions: [txn({ amount_text: "emitwalo esatu", amount_number: "30000", description: msg })] }));
    expect(c?.amount_minor).toBeNull();
    expect(c?.model_amount_minor).toBe("30000");
    expect(c?.review_reasons).toEqual(["amount_not_code_checked"]);
  });

  it("amount_unparsed: numerals code can't read", async () => {
    const msg = "paid Mukasa 25.000 for sugar";
    const { c } = await one(msg, output({ transactions: [txn({ amount_text: "25.000", amount_number: "25000", description: msg })] }));
    expect(c?.amount_minor).toBeNull();
    expect(c?.review_reasons).toEqual(["amount_unparsed"]);
  });

  it("excerpt_not_found: an amount the message doesn't contain", async () => {
    const { c } = await one("paid Mukasa 300k for sugar", output({ transactions: [txn({ amount_text: "3,000,000", amount_number: "3000000" })] }));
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
    const good = await one(msg, output({ transactions: [txn({ amount_text: "50k", amount_number: "50000", phone_token: "«P1»", counterparty_name: null, description: "sent 50k to «P1» for rent" })] }));
    expect(good.c?.counterparty.phone_token).toBe("«P1»");
    expect(good.c?.review_reasons).toEqual([]);
    expect(good.r.phoneTokens.get("«P1»")).toBe("+256772123456");
    expect(good.c?.locator).toEqual({ char_start: 0, char_end: msg.length });

    const bad = await one(msg, output({ transactions: [txn({ amount_text: "50k", amount_number: "50000", phone_token: "«P4»", description: "sent 50k" })] }));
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
    const txns = Array.from({ length: 11 }, (_, i) => txn({ amount_text: "1k", amount_number: "1000", direction: "in", description: `sold item ${i + 1} 1k` }));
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

describe("textLlm v1.1.0: currency by code, notices (B13 SMS-patterns step 8)", () => {
  it("a candidate carries the business currency, date_source and no provider or hint", async () => {
    const { c } = await one("paid Mukasa 300k for sugar", output());
    expect(c).toMatchObject({ currency: "UGX", date_source: "arrival", provider: null, kind_hint: null });
    const y = await one("paid Mukasa 300k for sugar yesterday", output({ transactions: [txn({ occurred_text: "yesterday", occurred_date: "2026-12-14" })] }));
    expect(y.c?.date_source).toBe("text");
  });

  it("USD in amount_text: cents by the table's exponent, amount_number agrees after scaling", async () => {
    const msg = "card paid USD 23.60 for the subscription";
    const { c } = await one(msg, output({ transactions: [txn({ amount_text: "USD 23.60", amount_number: "23.60", counterparty_name: null, description: msg })] }));
    expect(c).toMatchObject({ currency: "USD", amount_minor: 2360n, model_amount_minor: "2360", review_reasons: [] });
  });

  it("USD: a model reading off by a cent is amount_disagrees; code's parse wins", async () => {
    const msg = "card paid USD 23.60 for the subscription";
    const { c } = await one(msg, output({ transactions: [txn({ amount_text: "USD 23.60", amount_number: "23.61", counterparty_name: null, description: msg })] }));
    expect(c).toMatchObject({ amount_minor: 2360n, model_amount_minor: "2361", review_reasons: ["amount_disagrees"] });
  });

  it("UGX: a decimal amount_number finer than shillings can't agree", async () => {
    const { c } = await one("paid Mukasa 300k for sugar", output({ transactions: [txn({ amount_number: "300000.5" })] }));
    expect(c).toMatchObject({ amount_minor: 300_000n, model_amount_minor: null, review_reasons: ["amount_disagrees"] });
  });

  it.each([
    ["KES 500", "got KES 500 from Wanjiru"],
    ["$5", "paid $5 for airtime"],
  ])("currency_unknown for %s: no amount, no guess", async (amountText, msg) => {
    const { c } = await one(msg, output({ transactions: [txn({ amount_text: amountText, amount_number: amountText.replace(/\D/g, ""), counterparty_name: null, description: msg })] }));
    expect(c).toMatchObject({ currency: null, amount_minor: null, model_amount_minor: null, needs_review: true, review_reasons: ["currency_unknown"] });
  });

  it("intent notice → ok, no candidates even if the model listed some, notice without a pattern id", async () => {
    const { r } = await one("Your loan of UGX 50,000 is due tomorrow", output({ intent: "notice" }));
    expect(r).toMatchObject({ status: "ok", intent: "notice", candidates: [], notice: { pattern_id: null, reason: null } });
  });

  it("other intents have no notice", async () => {
    const { r } = await one("paid Mukasa 300k for sugar", output());
    expect(r.notice).toBeNull();
  });

  it("a business currency that isn't in the table throws before any call", async () => {
    const t = setup([]);
    await expect(textLlm("paid 5k", { ...CTX, currency: "EUR" }, t.deps)).rejects.toThrow(RangeError);
    expect(t.llm.requests).toHaveLength(0);
  });
});
