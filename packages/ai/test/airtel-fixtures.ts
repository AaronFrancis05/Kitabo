// Synthetic Airtel statement pages for B11 tests: the real layout's coordinates, made-up names,
// numbers and IDs (the real samples are git-ignored and never copied, rules/ai.md).
import type { PdfTextItem, PdfTextPage } from "../src/pdf/types.ts";

export const X = { left: 96.8, details: 135, credit: 439.7, debit: 466.1, balance: 491.4 } as const;

export interface FixtureRow {
  date: string; // "02/12/26"
  time: string; // "18:03 PM"
  type: string | null; // its own text object, e.g. "Money Sent"; null → `detail` holds everything
  detail: string; // "to TEST SHOP"
  more?: string[]; // wrapped details lines
  id: string; // digits
  /** The amount-column text objects as printed, each with its column: [["--","credit"],["2,000","debit"],["8,000","balance"]]. */
  amounts: Array<[string, keyof typeof X]>;
  /** Put the time, wrapped lines and ID at the top of the next page. */
  splitAfter?: boolean;
}

export interface FixtureHeader {
  account?: string;
  period?: string;
  totalOut: string;
  totalIn: string;
  opening: string;
  closing: string;
}

const it = (x: number, y: number, str: string): PdfTextItem => ({ x, y, w: str.length * 4, str });

export function airtelPages(h: FixtureHeader, rows: FixtureRow[]): PdfTextPage[] {
  const p1: PdfTextItem[] = [
    it(372, 79, "TEST HOLDER"),
    it(X.left, 123, "Balance statement for the period"),
    it(474, 123, h.account ?? "700000123"),
    it(X.left, 134, h.period ?? "01 Dec 2026 to 14 Dec 2026"),
    it(X.left, 176, "Summary"),
    it(X.left, 199, "Transaction Type"),
    it(465, 199, "Amount(UGX)"),
    it(X.left, 216, "Total Money Debited"),
    it(488, 216, h.totalOut),
    it(X.left, 233, "Total Money Credited"),
    it(488, 233, h.totalIn),
    it(X.left, 249, "Opening Balance"),
    it(488, 249, h.opening),
    it(X.left, 266, "Closing Balance"),
    it(488, 266, h.closing),
    it(X.left, 311, "Detailed Statement"),
    it(X.left, 332, "Date &"),
    it(X.left, 341, "Time"),
    it(X.details, 332, "Details"),
    it(X.credit, 332, "Credited"),
    it(X.debit, 332, "DebitedBalance"),
  ];
  const pages: PdfTextItem[][] = [p1];
  let page = p1;
  let y = 361;
  for (const r of rows) {
    page.push(it(X.left, y, r.date));
    if (r.type) {
      page.push(it(X.details, y + 0.1, r.type));
      page.push(it(X.details + 44, y + 0.1, r.detail));
    } else page.push(it(X.details, y + 0.1, r.detail));
    for (const [text, col] of r.amounts) page.push(it(X[col], y, text));
    let ny = y + 15;
    if (r.splitAfter) {
      page = [];
      pages.push(page);
      ny = 46;
    }
    page.push(it(X.left, ny, r.time));
    for (const m of r.more ?? []) {
      page.push(it(X.details, ny + 0.5, m));
      ny += 15;
    }
    page.push(it(X.details, ny + 0.5, `(${r.id})`));
    y = (r.splitAfter ? ny : ny) + 20;
  }
  pages.at(-1)!.push(it(164, y + 40, "Need Help? call 100 | Terms and conditions apply"));
  return pages.map((items, i) => ({ page: i + 1, width: 612, height: 792, scanned: false, items }));
}

/** Out of 10,000 opening: −2,000 (8,000), +500 (8,500), −1,000 (7,500). */
export const BASE_ROWS: FixtureRow[] = [
  { date: "02/12/26", time: "18:03 PM", type: "Money Sent", detail: "to TEST SUPPLIER", id: "100000000001", amounts: [["--", "credit"], ["2,000", "debit"], ["8,000", "balance"]] },
  { date: "03/12/26", time: "09:15 AM", type: "Money Deposit", detail: "to TEST CUSTOMER", id: "100000000002", amounts: [["500", "credit"], ["--", "debit"], ["8,500", "balance"]] },
  { date: "04/12/26", time: "23:59 PM", type: "Money Withdrawn", detail: "from TEST AGENT", id: "100000000003", amounts: [["--", "credit"], ["1,000", "debit"], ["7,500", "balance"]] },
];
export const BASE_HEADER: FixtureHeader = { totalOut: "3,000", totalIn: "500", opening: "10,000", closing: "7,500" };
