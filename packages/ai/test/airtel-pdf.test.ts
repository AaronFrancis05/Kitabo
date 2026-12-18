// airtel_pdf_text (B11): layout rules from the real samples, on synthetic pages (airtel-fixtures.ts).
import { describe, expect, it } from "vitest";
import { airtelPdfText, detectAirtelLayout, splitAmountTokens } from "../src/extractors/airtel-pdf.ts";
import { airtelPages, BASE_HEADER, BASE_ROWS, type FixtureRow } from "./airtel-fixtures.ts";

const ctx = { currencyExponent: 0 };
const parse = (rows: FixtureRow[] = BASE_ROWS, header = BASE_HEADER) => airtelPdfText(airtelPages(header, rows), ctx);
const withRow = (i: number, patch: Partial<FixtureRow>) => BASE_ROWS.map((r, j) => (j === i ? { ...r, ...patch } : r));

describe("splitAmountTokens", () => {
  it.each([
    ["5,149", ["5,149"]],
    ["20,000 --", ["20,000", "--"]],
    ["20,000 56", ["20,000", "56"]],
    ["204,575147,032", ["204,575", "147,032"]],
    ["110,00023,032", ["110,000", "23,032"]],
    ["20,000--", ["20,000", "--"]], // Q45: empty Debited cell glued to the Credited amount
    ["20,000-- 56", ["20,000", "--", "56"]],
  ])("%s", (text, want) => expect(splitAmountTokens(text)).toEqual(want));

  it("rejects text that isn't an amount", () => expect(splitAmountTokens("2,000 UGX")).toBeNull());

  it.each(["--20,000", "20,000--56", "20,000---", "20,000-"])("still rejects a glued dash anywhere but the end: %s", (text) =>
    expect(splitAmountTokens(text)).toBeNull(),
  );
});

describe("detectAirtelLayout", () => {
  it("recognises the layout", () => expect(detectAirtelLayout(airtelPages(BASE_HEADER, BASE_ROWS))).toBe(true));

  it("rejects another layout, so the caller can use the fallback extractor", () => {
    const pages = airtelPages(BASE_HEADER, BASE_ROWS);
    pages[0]!.items = pages[0]!.items.filter((i) => i.str !== "Detailed Statement");
    expect(detectAirtelLayout(pages)).toBe(false);
    expect(airtelPdfText(pages, ctx)).toMatchObject({ status: "unreadable", candidates: [] });
  });

  it("rejects a scanned page", () => {
    const pages = airtelPages(BASE_HEADER, BASE_ROWS);
    pages[0]!.scanned = true;
    expect(detectAirtelLayout(pages)).toBe(false);
  });
});

describe("airtelPdfText", () => {
  it("reads a clean statement: header, rows, direction, no model", () => {
    const res = parse();
    expect(res).toMatchObject({
      status: "ok",
      extractor_version: "airtel_pdf_text@1.0.1",
      prompt_version: null,
      statement: { provider: "airtel_money", period_from_text: "01 Dec 2026", period_to_text: "14 Dec 2026", opening_balance_text: "10,000", closing_balance_text: "7,500", wallet_last3: "123" },
      reconciliation: { ok: true, failures: [], firstBroken: null },
    });
    expect(res.candidates.map((c) => [c.occurred_local, c.provider_txn_type, c.counterparty.name, c.external_ref, c.direction, c.amount_minor, c.balance_after_minor])).toEqual([
      ["2026-12-02T18:03", "Money Sent", "TEST SUPPLIER", "100000000001", "out", 2_000n, 8_000n],
      ["2026-12-03T09:15", "Money Deposit", "TEST CUSTOMER", "100000000002", "in", 500n, 8_500n],
      ["2026-12-04T23:59", "Money Withdrawn", "TEST AGENT", "100000000003", "out", 1_000n, 7_500n],
    ]);
    const c = res.candidates[0]!;
    expect(c).toMatchObject({ occurred_text: "02/12/26 18:03 PM", fee_text: null, fee_minor: 0n, model_amount_minor: null, prompt_version: null, needs_review: false, locator: { page: 1, line: 1 } });
  });

  it("takes direction from the column: 'Money Deposit to X' in the Credited column is money in", () => {
    expect(parse().candidates[1]).toMatchObject({ provider_txn_type: "Money Deposit", direction: "in" });
  });

  it("ignores AM/PM: the time is already 24-hour", () => {
    const res = parse(withRow(0, { time: "18:03 AM" }));
    expect(res.candidates[0]!.occurred_local).toBe("2026-12-02T18:03");
  });

  it("reads amount objects that hold two columns, or glue them without a space", () => {
    const rows = [
      withRow(0, { amounts: [["--", "credit"], ["2,0008,000", "debit"]] })[0]!,
      withRow(1, { amounts: [["500 --", "credit"], ["8,500", "balance"]] })[1]!,
      withRow(2, { amounts: [["--", "credit"], ["1,000 7,500", "debit"]] })[2]!,
    ];
    const res = parse(rows);
    expect(res.reconciliation?.ok).toBe(true);
    expect(res.candidates.map((c) => [c.amount_minor, c.balance_after_minor])).toEqual([[2_000n, 8_000n], [500n, 8_500n], [1_000n, 7_500n]]);
  });

  it("follows a row onto the next page", () => {
    const res = parse(withRow(0, { splitAfter: true, type: "Money Sent", detail: "to TEST SUPPLIER T", more: ["/A TEST BRAND"] }));
    expect(res.reconciliation?.ok).toBe(true);
    expect(res.candidates[0]).toMatchObject({ occurred_local: "2026-12-02T18:03", external_ref: "100000000001", counterparty: { name: "TEST SUPPLIER T/A TEST BRAND" }, locator: { page: 1, line: 1 } });
    expect(res.candidates[1]!.locator).toEqual({ page: 2, line: 1 });
  });

  it("joins a wrapped T/A without a space, and other wraps with one", () => {
    const res = parse(withRow(0, { detail: "to TEST SUPPLIER LIMITED T", more: ["/A TEST", "BRAND"] }));
    expect(res.candidates[0]!.counterparty.name).toBe("TEST SUPPLIER LIMITED T/A TEST BRAND");
  });

  it("keeps rows whose type prints as null", () => {
    const res = parse(withRow(1, { type: null, detail: "null AM Test Pay Collections" }));
    expect(res.candidates[1]).toMatchObject({ provider_txn_type: "null", counterparty: { name: "AM Test Pay Collections" }, direction: "in", needs_review: false });
  });

  it("sends the whole statement to review when one balance doesn't run", () => {
    const res = parse(withRow(1, { amounts: [["500", "credit"], ["--", "debit"], ["8,600", "balance"]] }));
    expect(res.reconciliation).toMatchObject({ ok: false, firstBroken: { page: 1, line: 2 } });
    expect(res.candidates.every((c) => c.needs_review && c.review_reasons.includes("reconciliation_failed"))).toBe(true);
  });

  it("sends the whole statement to review when the printed totals disagree", () => {
    const res = parse(BASE_ROWS, { ...BASE_HEADER, totalIn: "600" });
    expect(res.reconciliation?.failures).toContainEqual({ check: "printed_total", side: "in", expectedMinor: 500n, printedMinor: 600n });
    expect(res.candidates.every((c) => c.needs_review)).toBe(true);
  });

  it("a row without exactly three amount tokens is unparsed, and the statement goes to review", () => {
    const res = parse(withRow(0, { amounts: [["2,000", "debit"], ["8,000", "balance"]] }));
    expect(res.candidates[0]!.review_reasons).toContain("amount_unparsed");
    expect(res.reconciliation?.ok).toBe(false);
    expect(res.candidates.every((c) => c.needs_review)).toBe(true);
  });

  it("a row with both credit and debit filled is unparsed", () => {
    const res = parse(withRow(0, { amounts: [["2,000", "credit"], ["2,000", "debit"], ["8,000", "balance"]] }));
    expect(res.candidates[0]!.review_reasons).toContain("amount_unparsed");
    expect(res.reconciliation?.ok).toBe(false);
  });

  it("a row missing its transaction ID or time sends the statement to review", () => {
    const pages = airtelPages(BASE_HEADER, BASE_ROWS);
    pages[0]!.items = pages[0]!.items.filter((i) => i.str !== "(100000000002)");
    const res = airtelPdfText(pages, ctx);
    expect(res.candidates[1]!.review_reasons).toContain("statement_incomplete");
    expect(res.reconciliation?.ok).toBe(false);
  });

  it("an impossible date sends the statement to review", () => {
    const res = parse(withRow(0, { date: "31/02/26" }));
    expect(res.candidates[0]!.occurred_local).toBeNull();
    expect(res.reconciliation?.ok).toBe(false);
  });

  it("a mismatch with a contiguous earlier statement fails continuity", () => {
    const res = airtelPdfText(airtelPages(BASE_HEADER, BASE_ROWS), { ...ctx, prior: { balanceAfterMinor: 9_999n, contiguous: true } });
    expect(res.reconciliation?.failures).toContainEqual({ check: "continuity", priorMinor: 9_999n, openingMinor: 10_000n });
  });

  it("is pure: the same pages give the same result twice", () => {
    const pages = airtelPages(BASE_HEADER, BASE_ROWS);
    expect(airtelPdfText(pages, ctx)).toEqual(airtelPdfText(pages, ctx));
  });
});
