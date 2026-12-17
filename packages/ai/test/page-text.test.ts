// pdfPageText (B20): a PDF text layer → plain lines for statement_lines_llm. Invented items only.
import { describe, expect, it } from "vitest";
import { pdfPageText } from "../src/pdf/page-text.ts";
import type { PdfTextItem } from "../src/pdf/types.ts";
import { airtelPages, BASE_HEADER, BASE_ROWS } from "./airtel-fixtures.ts";

const it_ = (x: number, y: number, str: string, w = str.length * 4): PdfTextItem => ({ x, y, w, str });
const page = (items: PdfTextItem[]) => ({ page: 1, width: 612, height: 792, scanned: false, items });

describe("pdfPageText", () => {
  it("groups items on one baseline (±2 pt) into a line, top to bottom, left to right", () => {
    const text = pdfPageText(page([it_(200, 100.5, "B"), it_(100, 100, "A"), it_(100, 50, "Title"), it_(100, 120, "next")]));
    expect(text).toBe("Title\nA  B\nnext");
  });
  it("joins close items with one space and keeps a column gap as two", () => {
    expect(pdfPageText(page([it_(10, 10, "Money", 20), it_(32, 10, "Sent", 16), it_(300, 10, "2,000")]))).toBe("Money Sent  2,000");
  });
  it("an empty page is an empty string", () => {
    expect(pdfPageText(page([]))).toBe("");
  });
  it("keeps every amount of a statement page in reading order", () => {
    const text = pdfPageText(airtelPages(BASE_HEADER, BASE_ROWS)[0]!);
    expect(text.indexOf("2,000")).toBeLessThan(text.indexOf("1,000"));
    expect(text).toContain("(100000000003)");
  });
});
