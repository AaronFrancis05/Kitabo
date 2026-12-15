// extractText routing (B13 step 7). No network; ai_usage rows prove how many calls were made.
import { describe, expect, it } from "vitest";
import { extractText, MAX_TEXT_CHARS } from "../src/extractors/extract-text.ts";
import { validateSmsPatterns } from "../src/extractors/sms-regex.ts";
import { fakeStop } from "../src/fake-llm.ts";
import { CTX, first, ok, output, retry, setup, txn } from "./text-fixtures.ts";

// INVENTED pattern: claims nothing about a real provider's format (Q35).
const PATTERNS = validateSmsPatterns({
  checked: "2026-12-15",
  source: "invented for tests",
  patterns: [{ id: "test_sent", provider: "test_wallet", regex: "TESTPAY sent UGX (?<amount>[\\d,]+) ref (?<external_ref>\\w+)", direction: "out", source: "invented", checked: "2026-12-15", verified: false }],
});

describe("extractText: no call", () => {
  it.each([
    ["empty", ""],
    ["whitespace", "   \n "],
    ["over 2,000 characters", "x".repeat(MAX_TEXT_CHARS + 1)],
  ])("%s → unreadable with zero calls", async (_label, msg) => {
    const t = setup([]);
    const r = await extractText(msg, CTX, t.deps);
    expect(r.status).toBe("unreadable");
    expect(r.candidates).toEqual([]);
    expect(t.llm.requests).toHaveLength(0);
    expect(t.usage.rows).toHaveLength(0);
  });

  it("exactly 2,000 characters after trimming is still read", async () => {
    const t = setup([ok(output({ intent: "other", transactions: [] }))]);
    await extractText(`  ${"x".repeat(MAX_TEXT_CHARS)}  `, CTX, t.deps);
    expect(t.usage.rows).toHaveLength(1);
  });

  it("an SMS that matches a pack pattern → sms_regex, zero calls", async () => {
    const t = setup([]);
    const r = await extractText("TESTPAY sent UGX 12,500 ref X9Y8", CTX, { ...t.deps, smsPatterns: PATTERNS });
    expect(r).toMatchObject({ status: "ok", extractor_version: "sms_regex@1.0.0", prompt_version: null, intent: "record_transaction" });
    expect(r.candidates[0]).toMatchObject({ amount_minor: 12_500n, external_ref: "X9Y8", direction: "out", needs_review: false });
    expect(t.usage.rows).toHaveLength(0);
  });

  it("the shipped Uganda pack is empty, so a forwarded SMS goes to the model (Q35)", async () => {
    const t = setup([ok(output({ transactions: [txn({ amount_text: "12,500", amount_minor: "12500", description: "TESTPAY sent UGX 12,500" })] }))]);
    const r = await extractText("TESTPAY sent UGX 12,500 ref X9Y8", CTX, t.deps);
    expect(r.extractor_version).toBe("text_llm@1.0.0");
    expect(t.usage.rows).toHaveLength(1);
  });
});

describe("extractText: one run()", () => {
  it("a typed message → one call, one ai_usage row, prompt text_message@1", async () => {
    const t = setup([ok(output())]);
    const r = await extractText("paid Mukasa 300k for sugar", CTX, t.deps);
    expect(r.status).toBe("ok");
    expect(t.usage.rows).toHaveLength(1);
    expect(t.usage.rows[0]).toMatchObject({ businessId: CTX.businessId, purpose: "text_message", promptVersion: "text_message@1", extractorVersion: "text_llm@1.0.0", jobMsgId: 7 });
  });

  it("intent other → not_bookkeeping, no candidates even if the model listed some", async () => {
    const t = setup([ok(output({ intent: "other" }))]);
    const r = await extractText("who won the match? 300k says Arsenal", CTX, t.deps);
    expect(r).toMatchObject({ status: "not_bookkeeping", intent: "other", candidates: [] });
  });

  it.each(["correction", "question_about_books"] as const)("intent %s → ok, no candidates, intent passed on", async (intent) => {
    const t = setup([ok(output({ intent }))]);
    const r = await extractText("that 300k was for rent, not sugar", CTX, t.deps);
    expect(r).toMatchObject({ status: "ok", intent, candidates: [] });
  });

  it("refused → refused", async () => {
    const t = setup([fakeStop(first.model, "refusal", "refusal")]);
    const r = await extractText("paid Mukasa 300k", CTX, t.deps);
    expect(r).toMatchObject({ status: "refused", candidates: [] });
  });

  it("invalid twice → invalid_output (one retry on the stronger model)", async () => {
    const t = setup([ok({ nope: 1 } as never), ok({ nope: 2 } as never, retry.model)]);
    const r = await extractText("paid Mukasa 300k", CTX, t.deps);
    expect(r).toMatchObject({ status: "invalid_output", candidates: [] });
    expect(t.llm.requests.map((q) => q.model)).toEqual([first.model, retry.model]);
  });

  it("truncated → invalid_output", async () => {
    const t = setup([fakeStop(first.model, "max_tokens", "max_tokens")]);
    const r = await extractText("paid Mukasa 300k", CTX, t.deps);
    expect(r.status).toBe("invalid_output");
  });
});
