// B20 step 13 (Q21): on Vercel every PDF came back unreadable, because pdfjs's fake worker loads
// import(workerSrc) from the runtime string "./pdf.worker.mjs", which Vercel's file tracer can't
// follow, so the file wasn't deployed. Its own file: pdfjs caches the worker loader after the
// first read, so workerSrc must point nowhere before any PDF in this module is read.
import { GlobalWorkerOptions } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { readPdfText } from "../src/pdf/pdf-text.ts";

const ONE_LINE_PDF = (() => {
  const stream = "BT /F1 10 Tf 100 700 Td (Detailed Statement of the sample account) Tj ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
})();

describe("readPdfText without pdfjs's worker file (as in the Vercel function)", () => {
  it("still reads, through globalThis.pdfjsWorker", async () => {
    GlobalWorkerOptions.workerSrc = "./no-such-pdf.worker.mjs"; // the deployed function had no such file
    const res = await readPdfText(ONE_LINE_PDF);
    expect(res).toMatchObject({ status: "ok" });
    expect(res.pages[0]!.items.map((i) => i.str)).toContain("Detailed Statement of the sample account");
  });
});
