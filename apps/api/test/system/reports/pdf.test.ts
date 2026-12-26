// B25 step 8: the drawn PDF, read back with pdfjs. Every word and amount of the stored figures is on the page,
// in Literata, inside the margins. Set REPORT_SAMPLES to a folder to keep the four sample PDFs.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { readPdfText, type PdfTextPage } from "@kitabo/ai/pdf";
import { businessDate } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { type ReportFigures, reportFigures } from "../../../src/system/reports/figures.ts";
import { INNER, PAGE, pt } from "../../../src/system/reports/layout.ts";
import { renderReport } from "../../../src/system/reports/pdf.ts";
import { reportWords } from "../../../src/system/reports/words.ts";
import { FRAMES, type Frame } from "./fixtures.ts";

const madeAt = (f: Frame) => new Date(`${f.made}T06:00:00Z`);
const figuresOf = (f: Frame) => reportFigures(f.facts, f.range, f.comment);
const squash = (s: string) => s.replace(/\s+/g, "");
async function pagesOf(bytes: Uint8Array): Promise<PdfTextPage[]> {
  const r = await readPdfText(bytes);
  if (r.status !== "ok") throw new Error(`not readable: ${r.status}`);
  return r.pages;
}
/** All words of a page in drawing order, without spaces: a wrapped line or a second font is no difference. */
const textOf = (p: PdfTextPage) => squash(p.items.map((i) => i.str).join(""));
const strings = (o: unknown): string[] => (typeof o === "string" ? [o] : o !== null && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => (k === "kind" ? [] : strings(v))) : []);

describe.each(Object.entries(FRAMES))("%s", (name, f) => {
  it("says every word of the frame, and every amount of the stored figures", async () => {
    const figures = figuresOf(f);
    const bytes = await renderReport(figures, madeAt(f));
    if (process.env.REPORT_SAMPLES) writeFileSync(join(process.env.REPORT_SAMPLES, `${name}.pdf`), bytes);
    const pages = await pagesOf(bytes);
    expect(pages).toHaveLength(name === "loss" ? 2 : 1);
    const all = pages.map(textOf).join("");
    const words = reportWords(figures, businessDate(madeAt(f), "Africa/Kampala"));
    expect(words).toEqual(f.words);
    for (const s of strings(words)) expect(all).toContain(squash(s));
    // Each table row, cell by cell in its own order: an amount can't sit in another row.
    for (const r of [...words.profit.rows, ...words.wallets.rows]) expect(all).toContain(squash(r.cells.join("")));
    pages.forEach((p, i) => expect(textOf(p)).toContain(`Page${i + 1}of${pages.length}`));
  });
});

describe("the page", () => {
  const loss = () => figuresOf(FRAMES.loss);
  const draw = (f: ReportFigures) => renderReport(f, new Date("2027-04-01T06:00:00Z"));

  it("amounts end at the same place in a column, digit under digit", async () => {
    const [p] = await pagesOf(await draw(loss()));
    const right = pt(PAGE.side + INNER);
    const ends = p!.items.filter((i) => /^\d{1,3}(,\d{3})+$/.test(i.str) && i.x + i.w > right - 5).map((i) => i.x + i.w);
    expect(ends.length).toBeGreaterThan(15);
    for (const e of ends) expect(Math.abs(e - right)).toBeLessThan(0.3);
    // Last month's column: 1,090,000 is as wide as 5,940,000, though a 1 is narrow in running text.
    const wide = p!.items.filter((i) => /^\d,\d{3},\d{3}$/.test(i.str) && i.x + i.w > right - 5).map((i) => i.w);
    expect(Math.max(...wide) - Math.min(...wide)).toBeLessThan(0.05);
  });
  it("the same report drawn twice is the same page", async () => {
    const [a, b] = await Promise.all([draw(loss()), draw(loss())]);
    expect((await pagesOf(a)).map((p) => p.items)).toEqual((await pagesOf(b)).map((p) => p.items));
  });
  it("is tagged, in English, titled, and carries its fonts", async () => {
    const raw = Buffer.from(await draw(loss())).toString("latin1");
    expect(raw).toMatch(/\/MarkInfo/);
    expect(raw).toMatch(/\/Lang \(en\)/);
    expect(raw).toMatch(/\/DisplayDocTitle true/);
    expect(new Set(raw.match(/\+Literata[A-Za-z-]*/g)).size).toBeGreaterThanOrEqual(3); // Regular, Medium, SemiBold
    expect(raw).not.toMatch(/Helvetica/);
  });

  const inside = (pages: PdfTextPage[]) => {
    for (const i of pages.flatMap((p) => p.items).filter((x) => x.str.trim() !== "")) {
      expect(i.x).toBeGreaterThanOrEqual(pt(PAGE.side) - 0.5);
      expect(i.x + i.w).toBeLessThanOrEqual(pt(PAGE.side + INNER) + 0.5);
    }
  };
  it("a long name with ŋ wraps and is never cut; one word too wide breaks", async () => {
    const shop = `Ŋŋoma ${"Hardware and Building Supplies ".repeat(5)}${"W".repeat(90)}`;
    const pages = await pagesOf(await draw({ ...loss(), shop }));
    expect(textOf(pages[0]!)).toContain(squash(shop));
    inside(pages);
  });
  it("amounts too wide for a column get smaller, never cut", async () => {
    const f = figuresOf(FRAMES.full_month), huge = "9223372036854775807";
    const pages = await pagesOf(await draw({ ...f, totals: { ...f.totals, sales: huge, profit: huge }, wallets: f.wallets.map((w) => ({ ...w, operating: `-${huge}` })) }));
    expect(textOf(pages[0]!)).toContain("-9,223,372,036,854,775,807".repeat(3));
    expect(textOf(pages[0]!)).toContain("UGX9,223,372,036,854,775,807");
    inside(pages);
  });
  it("six wallets: a second table, all of them inside the page", async () => {
    const f = figuresOf(FRAMES.so_far);
    const wallets = [1, 2, 3, 4, 5, 6].map((n) => ({ ...f.wallets[0]!, name: `MTN ${n}`, operating: String(n * 1111) }));
    const pages = await pagesOf(await draw({ ...f, wallets }));
    for (const n of [1, 2, 3, 4, 5, 6]) expect(pages.map(textOf).join("")).toContain(`+${(n * 1111).toLocaleString("en-US")}`);
    inside(pages);
  });
  it("sixty cost categories: the table goes on, and nothing touches the footer", async () => {
    const f = figuresOf(FRAMES.full_month);
    const costs = Array.from({ length: 60 }, (_, i) => ({ code: `c${i}`, name: `Own category number ${i + 1}`, amount: String(1000 + i), before: "0" }));
    const pages = await pagesOf(await draw({ ...f, costs }));
    const all = pages.map(textOf).join("");
    for (const c of costs) expect(all).toContain(squash(`${c.name}${Number(c.amount).toLocaleString("en-US")}`));
    for (const p of pages) {
      const foot = p.items.filter((i) => i.y > pt(PAGE.footerTop)).map((i) => i.str).join("");
      expect(squash(foot)).toMatch(/^StockiscountedwhenyoupayforitMadebyKitabo|^Stockiscounted/);
      expect(squash(foot)).not.toContain("category");
    }
  });
});
