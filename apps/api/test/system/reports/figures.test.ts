// B25 step 7: what a report says, and when it is a new report. The four frames come from the approved design data.
import { parseBusinessDate } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { cleanName, inputsHash, isWholeMonth, reportFigures, ReportFigures } from "../../../src/system/reports/figures.ts";
import type { ReportFacts } from "../../../src/system/reports/store.ts";
import { reportWords } from "../../../src/system/reports/words.ts";
import { costRows, FRAMES, factsFrom, type Row } from "./fixtures.ts";

const d = parseBusinessDate;
const NOV = FRAMES.full_month.range;
const wordsOf = (facts: ReportFacts, range = NOV) => reportWords(reportFigures(facts, range, null), d("2026-12-01"));
const sale = (amount: bigint, more: Partial<Row> = {}): Row => ({ wallet: "mtn", kind: "sale", direction: "in", category: "sales", amount, proof: "statements", ...more });
const small = (rows: Row[], more: Partial<Parameters<typeof factsFrom>[0]> = {}) =>
  factsFrom({ shop: "Sample Shop", rows, earliest: "2026-11-05", starts: { mtn: null, cash: null }, ...more });

describe("the approved frames", () => {
  it.each(Object.entries(FRAMES))("%s: every word and figure is the one on the frame", (_, f) => {
    expect(reportWords(reportFigures(f.facts, f.range, f.comment), d(f.made))).toEqual(f.words);
  });
  it("the stored figures survive JSON with money as strings", () => {
    const figures = reportFigures(FRAMES.loss.facts, FRAMES.loss.range, null);
    expect(ReportFigures.parse(JSON.parse(JSON.stringify(figures)))).toEqual(figures);
    expect(figures.totals.profit).toBe("-11250000");
  });
});

describe("what counts", () => {
  it("an item waiting for an answer is never in the profit (invariant 5)", () => {
    const f = reportFigures(small([sale(1000n), sale(70n, { waiting: true })]), NOV, null);
    expect([f.totals.sales, f.totals.profit, f.waiting.total, f.all_wallets.waiting_in]).toEqual(["1000", "1000", "70", "70"]);
  });
  it("a transfer is not income or a cost (invariant 6)", () => {
    const move = (wallet: "mtn" | "cash", direction: "in" | "out"): Row => ({ wallet, kind: "transfer", direction, category: "own_transfer", amount: 400n });
    const f = reportFigures(small([sale(1000n), move("mtn", "out"), move("cash", "in")]), NOV, null);
    expect([f.totals.profit, f.all_wallets.transfers, f.wallets.map((w) => w.transfers)]).toEqual(["1000", "0", ["-400", "400"]]);
  });
  it("refuses facts that contradict each other", () => {
    const facts = small([sale(1000n), sale(5n, { waiting: true })]);
    expect(() => reportFigures({ ...facts, period: { ...facts.period, sums: [{ ...facts.period.sums[0]!, total: "999" }] } }, NOV, null)).toThrow("the profit disagree");
    expect(() => reportFigures({ ...facts, period: { ...facts.period, waiting_total: "6" } }, NOV, null)).toThrow("waiting items disagree");
    expect(() => reportFigures({ ...facts, proof: { ...facts.proof, receipts: "1" } }, NOV, null)).toThrow("the sales disagree");
  });
  it("the month before shows only when all of it is in the books and this month is over", () => {
    const before = [sale(500n)];
    const has = (earliest: string, range = NOV, b = before) => reportFigures(small([sale(1n)], { earliest, before: b }), range, null).before !== null;
    expect(has("2026-10-01")).toBe(true);
    expect(has("2026-10-02")).toBe(false);
    expect(has("2026-10-01", NOV, [])).toBe(false);
    expect(has("2026-10-01", { start: d("2026-11-01"), end: d("2026-11-29") })).toBe(false);
    expect([isWholeMonth({ start: d("2028-02-01"), end: d("2028-02-29") }), isWholeMonth({ start: d("2026-12-01"), end: d("2026-12-31") })]).toEqual([true, true]);
  });
  it("costs: biggest first, ties in the pack's order, a refunded one can go below zero", () => {
    const f = reportFigures(small([...costRows("mtn", { transport: "50", rent: "50", stock: "90" }), { wallet: "mtn", kind: "expense", direction: "in", category: "utilities", amount: 7n }]), NOV, null);
    expect(f.costs.map((c) => [c.code, c.amount])).toEqual([["stock", "90"], ["rent", "50"], ["transport", "50"], ["utilities", "-7"]]);
  });
  it("is exact above 2^53", () => {
    expect(wordsOf(small([sale(9007199254740993n)])).lead).toBe("UGX\u00a09,007,199,254,740,993");
  });
});

describe("the words", () => {
  it("dates: the 1st alone, ordinals, and January beside December", () => {
    const at = (end: string) => { const w = wordsOf(small([sale(1n)]), { start: d(`${end.slice(0, 8)}01`), end: d(end) }); return [w.title, w.range]; };
    expect(at("2026-12-01")).toEqual(["December 2026, up to the 1st", "1 December 2026"]);
    expect([2, 3, 11, 12, 13, 21, 22, 23].map((n) => at(`2026-12-${String(n).padStart(2, "0")}`)[0]!.split(" ").at(-1))).toEqual(["2nd", "3rd", "11th", "12th", "13th", "21st", "22nd", "23rd"]);
    expect(at("2027-02-28")[0]).toBe("February 2027");
    const jan = wordsOf(small([sale(1n)], { before: [sale(2n)], earliest: "2026-12-01" }), { start: d("2027-01-01"), end: d("2027-01-31") });
    expect(jan.profit.head).toEqual(["UGX", "January", "December"]);
  });
  it("one item waiting reads as one, and break-even is earned UGX 0", () => {
    const w = wordsOf(small([sale(5n), sale(3500n, { waiting: true }), ...costRows("mtn", { rent: "5" })]));
    expect(w.waiting).toEqual(["1 item still needs your answer (UGX\u00a03,500)", "It isn’t in the profit below."]);
    expect([w.lead_label, w.lead, w.all_answered]).toEqual(["You earned", "UGX\u00a00", null]);
  });
  it("cash sales missing: names the wallets it counts; with cash income there is no note", () => {
    const starts = { mtn: null, airtel: null, cash: null };
    expect(wordsOf(small([sale(5n), sale(5n, { wallet: "airtel" })], { starts })).note).toBe("This counts MTN and Airtel only. Add your cash sales to see what you really earned.");
    expect(wordsOf(small([sale(5n), sale(5n, { wallet: "cash", waiting: true })], { starts })).note).toContain("This counts MTN only.");
    expect(wordsOf(small(costRows("cash", { rent: "5" }))).note).toBe("Add your cash sales to see what you really earned.");
    expect(wordsOf(small([sale(5n, { wallet: "cash" })])).note).toBeNull();
  });
  it("a wallet no statement has reached says Not known and asks for one", () => {
    const w = wordsOf(small([sale(5n)]));
    expect(w.wallets.rows.at(-1)!.cells).toEqual(["Money on 30 Nov", "Not known", "Not known", "Not known"]);
    expect(w.wallets.notes[0]).toBe("Kitabo doesn’t know how much was in MTN. Send a statement that covers this month.");
  });
  it("shares add up to 100, and refunds larger than sales give no share", () => {
    const thirds = wordsOf(small([sale(1n), sale(1n, { proof: "receipts" }), sale(1n, { proof: "messages" })])).sources.rows.map(([l]) => l);
    expect(thirds).toEqual(["Statements that balance, 34%", "Receipts, 33%", "Your voice notes and messages, 33%"]);
    expect(wordsOf(small([sale(9n), sale(4n, { direction: "out", proof: "messages" })])).sources.rows).toEqual([["Statements that balance", "9"], ["Your voice notes and messages", "-4"]]);
    expect(wordsOf(small(costRows("mtn", { rent: "5" }))).sources.rows).toEqual([]);
  });
  it("a second wallet of a kind gets a number, never a phone", () => {
    const facts = small([sale(5n)]);
    const twin = { ...facts.wallets[0]!, id: "00000000-0000-4000-8000-000000000009", sums: [] };
    expect(wordsOf({ ...facts, wallets: [facts.wallets[0]!, twin, facts.wallets[1]!] }).wallets.head).toEqual(["UGX", "All wallets", "MTN", "MTN 2", "Cash"]);
  });
  it("cleans typed names of control and direction characters, and cuts nothing", () => {
    expect(cleanName("  Ŋŋ\u0000 \u202eShop\n& Sons ", "x")).toBe("Ŋŋ Shop & Sons");
    expect(cleanName("\u200b\n", "Your shop")).toBe("Your shop");
    expect(cleanName("n".repeat(300), "x")).toHaveLength(300);
  });
  it("says no tax figure (invariant 14)", () => {
    for (const f of Object.values(FRAMES)) expect(JSON.stringify(reportWords(reportFigures(f.facts, f.range, f.comment), d(f.made))).replace("Licences, taxes and fees to government", "")).not.toMatch(/\btax/i);
  });
});

describe("the hash", () => {
  const figures = reportFigures(small([sale(1000n)]), NOV, null);
  it("is the same for the same figures, whatever the order of their keys", () => {
    const turned = Object.fromEntries(Object.entries(figures).reverse()) as ReportFigures;
    expect(inputsHash(turned, "a@1")).toBe(inputsHash(figures, "a@1"));
    expect(inputsHash(figures, "a@1")).toMatch(/^[0-9a-f]{64}$/);
  });
  it("changes with a figure, the shop's name, the comment and the layout", () => {
    const all = [figures, { ...figures, shop: "Other" }, { ...figures, comment: "Hello." }, reportFigures(small([sale(1001n)]), NOV, null)].map((f) => inputsHash(f, "a@1"));
    expect(new Set([...all, inputsHash(figures, "a@2")]).size).toBe(5);
  });
});
