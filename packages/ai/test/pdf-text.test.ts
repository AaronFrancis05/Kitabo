// readPdfText (B11, Q21): positions come back in top-left coordinates, and bad input is reported, not thrown.
import { describe, expect, it } from "vitest";
import { readPdfText, SCANNED_MIN_CHARS, TOO_MANY_PAGES } from "../src/pdf/pdf-text.ts";
import { lockedPdf } from "./locked-pdf.ts";
import { pagesPdf } from "./pages-pdf.ts";

/** A minimal one-page PDF (612 × 792 pt) with the given lines of Helvetica text at (x, yFromBottom). */
function tinyPdf(lines: Array<[number, number, string]>): Uint8Array {
  const stream = lines.map(([x, y, t]) => `BT /F1 10 Tf ${x} ${y} Td (${t}) Tj ET`).join("\n");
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
}

describe("readPdfText", () => {
  it("returns each text object with x and a top-down y", async () => {
    const res = await readPdfText(
      tinyPdf([
        [100, 700, "Detailed Statement of the sample account"],
        [440, 650, "2,000"],
      ]),
    );
    expect(res.status).toBe("ok");
    const page = res.pages[0]!;
    expect(page).toMatchObject({ page: 1, width: 612, height: 792, scanned: false });
    const amount = page.items.find((i) => i.str === "2,000")!;
    expect(amount.x).toBeCloseTo(440, 1);
    expect(amount.y).toBeCloseTo(142, 1);
    expect(page.items[0]!.y).toBeLessThan(amount.y);
  });

  it("marks a page with almost no text as scanned", async () => {
    const res = await readPdfText(tinyPdf([[100, 700, "x".repeat(SCANNED_MIN_CHARS - 1)]]));
    expect(res.status).toBe("ok");
    expect(res.pages[0]!.scanned).toBe(true);
  });

  it("reports bytes that are not a PDF as unreadable", async () => {
    const res = await readPdfText(new TextEncoder().encode("not a pdf at all"));
    expect(res).toMatchObject({ status: "unreadable", pages: [] });
    expect(res.status === "unreadable" && res.error).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/); // a class name, never the message
  });

  it("does not detach the caller's buffer", async () => {
    const bytes = tinyPdf([[100, 700, "Detailed Statement of the sample account"]]);
    await readPdfText(bytes);
    expect(bytes.byteLength).toBeGreaterThan(0);
  });

  it("a locked PDF: no password and a wrong one → needs_password; the right one → its text (B20 D2)", async () => {
    const bytes = lockedPdf("open-sesame", [[100, 700, "Detailed Statement of the locked account"]]);
    expect(await readPdfText(bytes)).toEqual({ status: "needs_password", pages: [] });
    expect(await readPdfText(bytes, { password: "wrong" })).toEqual({ status: "needs_password", pages: [] });
    const res = await readPdfText(bytes, { password: "open-sesame" });
    expect(res.status).toBe("ok");
    expect(res.pages[0]!.items.map((i) => i.str)).toEqual(["Detailed Statement of the locked account"]);
  });

  it("the page cap (SEC-32): a PDF over maxPages is unreadable before any page is read; at the cap it reads", async () => {
    expect(await readPdfText(pagesPdf(51), { maxPages: 50 })).toEqual({ status: "unreadable", pages: [], error: TOO_MANY_PAGES });
    const atCap = await readPdfText(pagesPdf(50), { maxPages: 50 });
    expect(atCap.status).toBe("ok");
    expect(atCap.pages).toHaveLength(50);
    expect((await readPdfText(pagesPdf(51))).pages).toHaveLength(51); // no cap given → every page (evals, local tools)
  });
});
