// B31 step 5: the answers' words (plan "Replies"). Invented figures.
import { parseBusinessDate, type Direction, type Kind } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { answerText, QUESTION_COPY, rangeText, type AnswerInput } from "../../../src/system/questions/compose.ts";
import type { BooksFacts } from "../../../src/system/questions/store.ts";
import { MAX_REPLY_CHARS } from "../../../src/system/whatsapp/send.ts";

const d = parseBusinessDate;
const TODAY = d("2026-12-24");
const row = (kind: Kind, direction: Direction, total: string, category: string = kind) => ({ kind, direction, category, total });
const facts = (sums: BooksFacts["sums"], more: Partial<BooksFacts> = {}): BooksFacts =>
  ({ result: "ok", currency: "UGX", sums, waiting: 0, waiting_total: "0", latest: d("2026-12-22"), ...more });
const say = (type: "sales" | "costs" | "profit", f: BooksFacts, start = "2026-12-21", end = "2026-12-24") =>
  answerText({ question: { type, period: "this_week" }, facts: f, range: { start: d(start), end: d(end) }, today: TODAY, categoryName: null });
const sayCategory = (category: string, name: string | null, f: BooksFacts) =>
  answerText({ question: { type: "category", category, period: "last_month" }, facts: f, range: { start: d("2026-11-01"), end: d("2026-11-30") }, today: TODAY, categoryName: name });
const WEEK = [row("sale", "in", "2400000"), row("other_income", "in", "10000"), row("stock_purchase", "out", "1700000", "stock"), row("expense", "out", "58000", "transport")];

describe("answerText", () => {
  it("sales: the plan's example, with items waiting", () => {
    expect(say("sales", facts([row("sale", "in", "620000"), row("sale", "out", "8000"), row("other_income", "in", "5000")], { waiting: 2, waiting_total: "143000" }))).toBe(
      "Sales, 21 to 24 Dec: UGX 612,000.\n2 items still need your answer (UGX 143,000), so they aren't counted.\nYour latest record is from 22 Dec.");
  });
  it("profit: the plan's example", () => {
    expect(say("profit", facts(WEEK), "2026-12-01")).toBe(
      "You earned UGX 652,000, 1 to 24 Dec.\nMoney in: UGX 2,410,000\nMoney out: UGX 1,758,000\nLoans, your own money and transfers are left out.\nYour latest record is from 22 Dec.");
  });
  it("a loss is said in words, never as a negative earning", () => {
    const text = say("profit", facts([row("sale", "in", "19000"), row("expense", "out", "100000")]), "2026-12-01");
    expect(text).toContain("Your costs were more than your sales: UGX 81,000, 1 to 24 Dec.");
    expect(text).not.toContain("-");
  });
  it("break-even, and a period with only loans", () => {
    expect(say("profit", facts([row("sale", "in", "5"), row("expense", "out", "5")]))).toContain("The same amount came in and went out, 21 to 24 Dec.");
    expect(say("profit", facts([row("loan_in", "in", "500000")]))).toContain("No sales or costs confirmed, 21 to 24 Dec.");
  });
  it("costs, and one category by its name", () => {
    expect(say("costs", facts(WEEK))).toContain("Costs, 21 to 24 Dec: UGX 1,758,000.");
    expect(sayCategory("transport", "Transport and delivery", facts(WEEK))).toContain("Transport and delivery, 1 to 30 Nov: UGX 58,000.");
  });
  it("one item waiting reads as one", () => {
    expect(say("sales", facts(WEEK, { waiting: 1, waiting_total: "3500" }))).toContain("1 item still needs your answer (UGX 3,500), so it isn't counted.");
  });
  it("nothing confirmed: says so with the waiting and latest lines, and no figure of zero", () => {
    for (const type of ["sales", "costs", "profit"] as const) {
      expect(say(type, facts([], { waiting: 2, waiting_total: "143000" }))).toBe(
        "I have no confirmed records for 21 to 24 Dec.\n2 items still need your answer (UGX 143,000), so they aren't counted.\nYour latest record is from 22 Dec.");
    }
    expect(say("sales", facts([], { latest: null }))).toBe("I have no confirmed records for 21 to 24 Dec.");
  });
  it("other records but none of the kind asked for: never UGX 0", () => {
    expect(say("sales", facts([row("expense", "out", "5000")]))).toContain("I have no confirmed sales for 21 to 24 Dec.");
    expect(say("costs", facts([row("sale", "in", "5000")]))).toContain("I have no confirmed costs for 21 to 24 Dec.");
    expect(sayCategory("rent", "Rent", facts(WEEK))).toContain("I have no confirmed costs under Rent for 1 to 30 Nov.");
  });
  it("sales refunded in full are a real zero, and more refunds than sales go below it", () => {
    expect(say("sales", facts([row("sale", "in", "5000"), row("sale", "out", "5000")]))).toContain("UGX 0.");
    expect(say("sales", facts([row("sale", "in", "5000"), row("sale", "out", "9000")]))).toContain("-UGX 4,000.");
  });
  it("is exact above 2^53", () => {
    expect(say("sales", facts([row("sale", "in", "9007199254740993")]))).toContain("UGX 9,007,199,254,740,993.");
  });
  it("every reply stays under 600 characters at the largest amounts", () => {
    const most = "9".repeat(30);
    const big = facts([row("sale", "in", most), row("expense", "out", `1${most}`.slice(0, 30), "licences_taxes")], { waiting: 999_999, waiting_total: most, latest: d("2025-12-22") });
    for (const type of ["sales", "costs", "profit"] as const) expect([...say(type, big, "2025-12-29", "2026-01-04")].length).toBeLessThan(MAX_REPLY_CHARS);
    expect([...sayCategory("licences_taxes", "x".repeat(60), big)].length).toBeLessThan(MAX_REPLY_CHARS);
    for (const text of Object.values(QUESTION_COPY)) expect([...text].length).toBeLessThan(MAX_REPLY_CHARS);
  });
  it("no fixed reply or answer gives a tax figure (invariant 14)", () => {
    expect(QUESTION_COPY.tax).not.toMatch(/\d/);
    expect(QUESTION_COPY.not_owner).not.toMatch(/\d/);
  });
});

describe("rangeText", () => {
  it.each<[string, string, string]>([
    ["2026-12-24", "2026-12-24", "24 Dec"],
    ["2026-12-01", "2026-12-24", "1 to 24 Dec"],
    ["2026-11-28", "2026-12-04", "28 Nov to 4 Dec"],
    ["2025-12-29", "2026-01-04", "29 Dec 2025 to 4 Jan 2026"],
    ["2025-11-01", "2025-11-30", "1 to 30 Nov 2025"],
    ["2025-12-22", "2025-12-22", "22 Dec 2025"],
  ])("%s to %s → %s", (start, end, want) => {
    const range: AnswerInput["range"] = { start: d(start), end: d(end) };
    expect(rangeText(range, TODAY)).toBe(want);
  });
});
