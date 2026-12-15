// statement_lines_llm with a scripted model (B12 steps 9 and 10). No network.
import { describe, expect, it } from "vitest";
import type { Caps } from "../src/caps.ts";
import { chunkLines, numberPageLines, renderChunk } from "../src/extractors/chunk.ts";
import { statementLinesLlm, type StatementLinesDeps } from "../src/extractors/statement-lines.ts";
import type { StatementPageOutput } from "../src/extractors/statement-page-schema.ts";
import { FakeLLM, fakeOk, fakeStop, type FakeStep } from "../src/fake-llm.ts";
import { ROUTES } from "../src/providers.ts";
import { GOOD_PAGE, GOOD_PAGE_2, P2_LINES, page, PAGE_1, PAGE_2 } from "./statement-fixtures.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

const BIZ = "00000000-0000-4000-8000-000000000001";
const BIZ_2 = "00000000-0000-4000-8000-000000000002";
const CAPS: Caps = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n };
const { first, retry } = ROUTES.anthropic;
const CTX = { businessId: BIZ, sourceId: null, job: { queue: "ai_extract", msgId: 3 }, currencyExponent: 0 };

function setup(script: FakeStep[]) {
  const llm = new FakeLLM(script, "anthropic");
  const usage = new MemoryUsageStore();
  const deps: StatementLinesDeps = { llm, usage, caps: CAPS, log: memoryLog(), now: () => Date.parse("2026-12-15T09:00:00Z"), rand: () => 0.5, randomBytes: (n) => new Uint8Array(n) };
  return { llm, usage, deps };
}
const ok = (out: StatementPageOutput, model = first.model) => fakeOk(model, out);

describe("chunking (aip §4.2.5)", () => {
  it("numbers physical lines, skipping blanks, and cuts 60-line chunks", () => {
    expect(numberPageLines("a\n\n  \nb\r\nc")).toEqual([{ lineNo: 1, text: "a" }, { lineNo: 4, text: "b" }, { lineNo: 5, text: "c" }]);
    const lines = numberPageLines(Array.from({ length: 130 }, (_, i) => `row ${i + 1}`).join("\n"));
    expect(chunkLines(lines).map((c) => [c[0]!.lineNo, c.at(-1)!.lineNo])).toEqual([[1, 60], [61, 120], [121, 130]]);
    expect(renderChunk(lines.slice(0, 2))).toBe("[1] row 1\n[2] row 2");
  });
});

describe("statementLinesLlm (step 9)", () => {
  it("reads two pages into located, versioned candidates with amounts parsed by code", async () => {
    const t = setup([ok(GOOD_PAGE), ok(GOOD_PAGE_2)]);
    const r = await statementLinesLlm([PAGE_1, PAGE_2], CTX, t.deps);
    expect(r.status).toBe("ok");
    expect(r.extractor_version).toBe("statement_lines_llm@1.0.0");
    expect(r.prompt_version).toBe("statement_lines@1");
    expect(r.candidates.map((c) => c.locator)).toEqual([{ page: 1, line: 6 }, { page: 1, line: 7 }, { page: 2, line: 1 }, { page: 2, line: 3 }]);
    expect(r.candidates.map((c) => [c.amount_minor, c.fee_minor, c.balance_after_minor])).toEqual([
      [50_000n, 0n, 150_000n], [30_000n, 500n, 119_500n], [20_000n, 700n, 98_800n], [15_000n, 0n, 113_800n],
    ]);
    for (const c of r.candidates) {
      expect(c).toMatchObject({ extractor_version: "statement_lines_llm@1.0.0", prompt_version: "statement_lines@1", needs_review: false, review_reasons: [] });
    }
    expect(r.reconciliation).toMatchObject({ ok: true, failures: [], firstBroken: null, rerunPage: null });
    expect(r.statement).toMatchObject({ opening_balance_text: "UGX 100,000.00", closing_balance_text: "UGX 113,800.00" });
    expect(r.candidates[0]!.counterparty).toEqual({ name: "NAKATO SARAH", phone_token: "«P2»" });
    expect([...r.phoneTokens]).toEqual([["«P1»", "+256772123456"], ["«P2»", "+256701234567"], ["«P3»", "+256752987654"]]);
    expect(t.llm.requests).toHaveLength(2);
    expect(t.usage.rows.map((u) => [u.purpose, u.promptVersion, u.extractorVersion])).toEqual([
      ["statement_lines", "statement_lines@1", "statement_lines_llm@1.0.0"], ["statement_lines", "statement_lines@1", "statement_lines_llm@1.0.0"],
    ]);
    expect(t.llm.requests[0]!.user).toContain("[6] 01/12/2026 09:15 | Received | From NAKATO SARAH «P2» |");
  });

  it("sends the same system prompt for two tenants (one cache entry, ADR-0012)", async () => {
    const a = setup([ok(GOOD_PAGE), ok(GOOD_PAGE_2)]);
    const b = setup([ok(GOOD_PAGE), ok(GOOD_PAGE_2)]);
    await statementLinesLlm([PAGE_1, PAGE_2], CTX, a.deps);
    await statementLinesLlm([PAGE_1, PAGE_2], { ...CTX, businessId: BIZ_2 }, b.deps);
    expect(a.llm.requests[0]!.system).toBe(b.llm.requests[0]!.system);
    expect(a.llm.requests[0]!.system).not.toContain(BIZ);
  });

  it("splits a 130-line page into 3 chunks and keeps the line numbers", async () => {
    const text = Array.from({ length: 130 }, (_, i) => `row ${i + 1}`).join("\n");
    const t = setup([ok(page([], { opening_balance_text: "100" })), ok(page([])), ok(page([], { closing_balance_text: "100" }))]);
    const r = await statementLinesLlm([text], CTX, t.deps);
    expect(r.status).toBe("ok");
    const users = t.llm.requests.map((q) => q.user);
    expect(users).toHaveLength(3);
    expect(users[0]).toContain("[1] row 1\n");
    expect(users[0]).toContain("[60] row 60\n</document>");
    expect(users[1]).toContain("[61] row 61\n");
    expect(users[2]).toContain("[121] row 121\n");
    expect(users[2]).toContain("[130] row 130\n</document>");
    expect(r.reconciliation?.ok).toBe(true);
  });

  it("splits a truncated chunk in half once", async () => {
    const text = "a\nb\nc\nd";
    const t = setup([fakeStop(first.model, "max_tokens", "max_tokens"), ok(page([], { opening_balance_text: "5" })), ok(page([], { closing_balance_text: "5" }))]);
    const r = await statementLinesLlm([text], CTX, t.deps);
    expect(r.status).toBe("ok");
    expect(t.llm.requests.map((q) => q.user.split("\n").slice(1, -1))).toEqual([["[1] a", "[2] b", "[3] c", "[4] d"], ["[1] a", "[2] b"], ["[3] c", "[4] d"]]);
  });

  it("a second truncation marks the page unreadable", async () => {
    const t = setup([fakeStop(first.model, "max_tokens", "max_tokens"), fakeStop(first.model, "max_tokens", "max_tokens")]);
    const r = await statementLinesLlm(["a\nb\nc\nd"], CTX, t.deps);
    expect(r.status).toBe("unreadable");
    expect(r.pages).toEqual([{ page: 1, status: "unreadable" }]);
    expect(t.llm.requests).toHaveLength(2);
  });

  it("a refused page makes the statement partial, every line goes to review, and nothing is re-run", async () => {
    const t = setup([ok(GOOD_PAGE), fakeStop(first.model, "refusal", "refusal")]);
    const r = await statementLinesLlm([PAGE_1, PAGE_2], CTX, t.deps);
    expect(r.status).toBe("partial");
    expect(r.pages.map((p) => p.status)).toEqual(["ok", "refused"]);
    expect(r.candidates).toHaveLength(2);
    for (const c of r.candidates) expect(c).toMatchObject({ needs_review: true, review_reasons: ["statement_incomplete"] });
    expect(r.reconciliation?.ok).toBe(false);
    expect(t.llm.requests).toHaveLength(2);
  });

  it("a line number that wasn't sent makes the page invalid", async () => {
    const t = setup([ok(page([{ ...P2_LINES[0]!, line_no: 99 }]))]);
    const r = await statementLinesLlm([PAGE_2], CTX, t.deps);
    expect(r.status).toBe("invalid_output");
    expect(r.candidates).toEqual([]);
  });

  it("a token the tokeniser didn't issue is dropped and flagged", async () => {
    const forged = { ...GOOD_PAGE, lines: [{ ...GOOD_PAGE.lines[0]!, phone_token: "«P9»" }, GOOD_PAGE.lines[1]!] };
    const t = setup([ok(forged), ok(GOOD_PAGE_2)]);
    const r = await statementLinesLlm([PAGE_1, PAGE_2], CTX, t.deps);
    expect(r.candidates[0]!.counterparty.phone_token).toBeNull();
    expect(r.candidates[0]!.review_reasons).toEqual(["unknown_phone_token"]);
  });

  it("a page that isn't a financial document gives not_bookkeeping and no candidates", async () => {
    const t = setup([ok(page([], {}, { not_a_financial_document: true }))]);
    const r = await statementLinesLlm(["Dear friend, happy birthday"], CTX, t.deps);
    expect(r).toMatchObject({ status: "not_bookkeeping", candidates: [], reconciliation: null, statement: null });
  });
});

describe("reconcile and re-run (step 10, aip §8)", () => {
  const misread = page([{ ...P2_LINES[0]!, balance_after_text: "98,000.00" }, P2_LINES[1]!], { closing_balance_text: "UGX 113,800.00" });

  it("re-runs only the broken page, once, on the stronger model, and accepts it when it reconciles", async () => {
    const t = setup([ok(GOOD_PAGE), ok(misread), ok(GOOD_PAGE_2, retry.model)]);
    const r = await statementLinesLlm([PAGE_1, PAGE_2], CTX, t.deps);
    expect(t.llm.requests.map((q) => q.model)).toEqual([first.model, first.model, retry.model]);
    expect(t.llm.requests[2]!.user).toContain("[1] 03/12/2026 16:45");
    expect(t.llm.requests[2]!.user).not.toContain("[6] 01/12/2026");
    expect(r.reconciliation).toMatchObject({ ok: true, rerunPage: 2 });
    expect(r.candidates.every((c) => !c.needs_review)).toBe(true);
    expect(t.usage.rows).toHaveLength(3);
  });

  it("still broken after the re-run: every line of the statement goes to review", async () => {
    const t = setup([ok(GOOD_PAGE), ok(misread), ok(misread, retry.model)]);
    const r = await statementLinesLlm([PAGE_1, PAGE_2], CTX, t.deps);
    expect(t.llm.requests).toHaveLength(3); // exactly one re-run
    expect(r.status).toBe("ok");
    expect(r.reconciliation).toMatchObject({ ok: false, rerunPage: 2, firstBroken: { page: 2, line: 1 } });
    expect(r.candidates).toHaveLength(4);
    for (const c of r.candidates) {
      expect(c.needs_review).toBe(true);
      expect(c.review_reasons[0]).toBe("reconciliation_failed");
    }
  });

  it("a misread closing balance re-runs the page that carries it", async () => {
    const badClosing = { ...GOOD_PAGE_2, header: { ...GOOD_PAGE_2.header, closing_balance_text: "UGX 118,300.00" } };
    const t = setup([ok(GOOD_PAGE), ok(badClosing), ok(GOOD_PAGE_2, retry.model)]);
    const r = await statementLinesLlm([PAGE_1, PAGE_2], CTX, t.deps);
    expect(r.reconciliation).toMatchObject({ ok: true, rerunPage: 2 });
  });

  it("a contiguous prior balance that doesn't match fails, after one re-run of the opening page", async () => {
    const t = setup([ok(GOOD_PAGE), ok(GOOD_PAGE_2), ok(GOOD_PAGE, retry.model)]);
    const r = await statementLinesLlm([PAGE_1, PAGE_2], { ...CTX, prior: { balanceAfterMinor: 90_000n, contiguous: true } }, t.deps);
    expect(r.reconciliation).toMatchObject({ ok: false, rerunPage: 1 });
    expect(r.reconciliation!.failures).toEqual([{ check: "continuity", priorMinor: 90_000n, openingMinor: 100_000n }]);
  });

  it("a gapped prior balance is only flagged", async () => {
    const t = setup([ok(GOOD_PAGE), ok(GOOD_PAGE_2)]);
    const r = await statementLinesLlm([PAGE_1, PAGE_2], { ...CTX, prior: { balanceAfterMinor: 90_000n, contiguous: false } }, t.deps);
    expect(r.reconciliation).toMatchObject({ ok: true, continuityGap: true, rerunPage: null });
  });
});
