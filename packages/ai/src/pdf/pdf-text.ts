// The PDF text layer with positions (aip §4.2, Q21, B11). The only file that imports pdfjs-dist,
// and it is reached through the `@kitabo/ai/pdf` subpath, not the package index, so the api
// bundle carries no pdfjs until the media pipeline (B20) needs it.
// Nothing here reads the page as instructions: items are plain strings with coordinates.
// pdfjs-dist 6 no longer evaluates font code with `eval`/`new Function` (0 hits in the legacy build, s27).
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PdfTextItem, PdfTextPage } from "./types.ts";

export type { PdfTextItem, PdfTextPage };

export type PdfTextResult =
  | { status: "ok"; pages: PdfTextPage[] }
  | { status: "needs_password" | "unreadable"; pages: [] };

export const SCANNED_MIN_CHARS = 40;

/** pdfjs verbosity: errors only, so page content never reaches the logs. */
const VERBOSITY_ERRORS = 0;

export async function readPdfText(bytes: Uint8Array, opts: { password?: string } = {}): Promise<PdfTextResult> {
  // pdfjs may transfer (detach) the buffer it is given, so hand it a copy.
  const task = getDocument({
    data: new Uint8Array(bytes),
    password: opts.password,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: true,
    verbosity: VERBOSITY_ERRORS,
  });
  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    await task.destroy().catch(() => undefined);
    const name = (err as { name?: string } | null)?.name;
    return { status: name === "PasswordException" ? "needs_password" : "unreadable", pages: [] };
  }
  try {
    const pages: PdfTextPage[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const { width, height } = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: PdfTextItem[] = [];
      let chars = 0;
      for (const it of content.items) {
        if (!("str" in it)) continue;
        const str = it.str.trim();
        if (!str) continue;
        chars += str.replace(/\s/g, "").length;
        items.push({ x: it.transform[4] as number, y: height - (it.transform[5] as number), w: it.width, str });
      }
      pages.push({ page: p, width, height, scanned: chars < SCANNED_MIN_CHARS, items });
      page.cleanup();
    }
    return { status: "ok", pages };
  } catch {
    return { status: "unreadable", pages: [] };
  } finally {
    await task.destroy();
  }
}
