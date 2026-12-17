// A PDF page's text layer as plain lines (B20), for statement_lines_llm on a layout we have no parser
// for. Pure, no pdfjs: items on one baseline (± tolerance) form a line, read left to right; a wide gap
// between items becomes two spaces so columns stay apart. Line order is top to bottom.
import type { PdfTextPage } from "./types.ts";

/** Items whose baselines differ by at most this many points share a line. */
export const LINE_TOLERANCE_PT = 2;
/** A horizontal gap wider than this (points) is printed as a column break. */
export const COLUMN_GAP_PT = 8;

export function pdfPageText(page: PdfTextPage): string {
  const items = [...page.items].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { y: number; items: typeof items }[] = [];
  for (const it of items) {
    const last = lines.at(-1);
    if (last && Math.abs(it.y - last.y) <= LINE_TOLERANCE_PT) last.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines
    .map((l) => {
      const row = l.items.sort((a, b) => a.x - b.x);
      let out = "";
      let end = -Infinity;
      for (const it of row) {
        if (out !== "") out += it.x - end > COLUMN_GAP_PT ? "  " : " ";
        out += it.str;
        end = it.x + it.w;
      }
      return out;
    })
    .join("\n");
}
