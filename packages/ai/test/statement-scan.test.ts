// statement_scan_llm (B12 step 11). Groq: no call, no spend. Anthropic (fake): the PDF goes in a
// document, and lines go through the same normalise and reconcile path as text.
import { describe, expect, it } from "vitest";
import type { Caps } from "../src/caps.ts";
import { statementScanLlm, type StatementScanDeps } from "../src/extractors/statement-scan.ts";
import { FakeLLM, fakeOk, type FakeStep } from "../src/fake-llm.ts";
import type { Provider } from "../src/llm.ts";
import { ROUTES } from "../src/providers.ts";
import { GOOD_PAGE, GOOD_PAGE_2, P2_LINES, page } from "./statement-fixtures.ts";
import { memoryLog, MemoryUsageStore } from "./helpers.ts";

const CAPS: Caps = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n };
const CTX = { businessId: "00000000-0000-4000-8000-000000000001", currencyExponent: 0 };
const PDF_A = "JVBERi0xLjQKJcfsj6IK";
const PDF_B = "JVBERi0xLjQKJeLjz9MK";
const SCANS = [{ page: 3, pdfBase64: PDF_A }, { page: 4, pdfBase64: PDF_B }];

function setup(provider: Provider, script: FakeStep[] = []) {
  const llm = new FakeLLM(script, provider);
  const usage = new MemoryUsageStore();
  const deps: StatementScanDeps = { llm, usage, caps: CAPS, log: memoryLog(), now: () => Date.parse("2026-12-15T09:00:00Z"), rand: () => 0.5, randomBytes: (n) => new Uint8Array(n) };
  return { llm, usage, deps };
}

describe("statementScanLlm on Groq", () => {
  it("makes no call, writes no ai_usage row, and returns unreadable", async () => {
    const t = setup("groq");
    const r = await statementScanLlm(SCANS, CTX, t.deps);
    expect(r).toMatchObject({ status: "unreadable", reason: "provider_cannot_read_pdf", candidates: [], reconciliation: null });
    expect(r.pages).toEqual([{ page: 3, status: "unreadable" }, { page: 4, status: "unreadable" }]);
    expect(t.llm.requests).toHaveLength(0);
    expect(t.usage.rows).toHaveLength(0);
  });
});

describe("statementScanLlm on Anthropic (fake)", () => {
  const { first, retry } = ROUTES.anthropic;
  // Scanned lines are numbered by the model; the fixture's outputs serve as its answers.
  const scanned1 = GOOD_PAGE;
  const scanned2 = { ...GOOD_PAGE_2, lines: GOOD_PAGE_2.lines.map((l) => ({ ...l, phone_token: null })) };

  it("sends each page as its own PDF document, and reconciles through the shared path", async () => {
    const t = setup("anthropic", [fakeOk(first.model, scanned1), fakeOk(first.model, scanned2)]);
    const r = await statementScanLlm(SCANS, CTX, t.deps);
    expect(t.llm.requests.map((q) => q.documents)).toEqual([[{ kind: "pdf", base64: PDF_A }], [{ kind: "pdf", base64: PDF_B }]]);
    expect(t.llm.requests[0]!.user).toContain("One scanned page");
    expect(r).toMatchObject({ status: "ok", reason: null, extractor_version: "statement_scan_llm@1.0.0", prompt_version: "statement_scan@1" });
    expect(r.candidates.map((c) => c.locator.page)).toEqual([3, 3, 4, 4]);
    expect(r.candidates.map((c) => c.amount_minor)).toEqual([50_000n, 30_000n, 20_000n, 15_000n]);
    expect(r.reconciliation).toMatchObject({ ok: true, rerunPage: null });
    expect(t.usage.rows.map((u) => u.purpose)).toEqual(["statement_scan", "statement_scan"]);
  });

  it("drops any phone token on a scan (nothing was tokenised)", async () => {
    const t = setup("anthropic", [fakeOk(first.model, scanned1), fakeOk(first.model, scanned2)]);
    const r = await statementScanLlm(SCANS, CTX, t.deps);
    expect(r.candidates[0]!.counterparty.phone_token).toBeNull();
    expect(r.candidates[0]!.review_reasons).toEqual(["unknown_phone_token"]);
  });

  it("re-runs the broken scanned page once on the stronger model, reporting its source page number", async () => {
    const misread = page([{ ...P2_LINES[0]!, balance_after_text: "98,000.00", phone_token: null }, { ...P2_LINES[1]!, phone_token: null }], { closing_balance_text: "UGX 113,800.00" });
    const t = setup("anthropic", [fakeOk(first.model, scanned1), fakeOk(first.model, misread), fakeOk(retry.model, misread)]);
    const r = await statementScanLlm(SCANS, CTX, t.deps);
    expect(t.llm.requests.map((q) => [q.model, q.documents![0]!.base64])).toEqual([[first.model, PDF_A], [first.model, PDF_B], [retry.model, PDF_B]]);
    expect(r.reconciliation).toMatchObject({ ok: false, rerunPage: 4, firstBroken: { page: 4, line: 1 } });
    expect(r.candidates.every((c) => c.needs_review)).toBe(true);
  });

  it("rejects bad input before any call", async () => {
    const t = setup("anthropic");
    await expect(statementScanLlm([{ page: 1, pdfBase64: "abc\ndef" }], CTX, t.deps)).rejects.toThrow(RangeError);
    await expect(statementScanLlm([{ page: 0, pdfBase64: PDF_A }], CTX, t.deps)).rejects.toThrow(RangeError);
    expect(t.llm.requests).toHaveLength(0);
  });
});
