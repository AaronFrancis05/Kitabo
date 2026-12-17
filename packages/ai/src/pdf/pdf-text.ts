// The PDF text layer with positions (aip §4.2, Q21, B11). The only file that imports pdfjs-dist,
// and it is reached through the `@kitabo/ai/pdf` subpath, not the package index, so the api
// bundle carries no pdfjs until the media pipeline (B20) needs it.
// Nothing here reads the page as instructions: items are plain strings with coordinates.
// pdfjs-dist 6 no longer evaluates font code with `eval`/`new Function` (0 hits in the legacy build, s27).
// On Node pdfjs runs a "fake worker" on this thread: it uses globalThis.pdfjsWorker if set, else
// it does `import(workerSrc)` from the runtime string "./pdf.worker.mjs". Vercel's file tracer
// can't follow that string, so the file was missing from the function and every PDF came back
// unreadable (B20 step 13, Q21). Importing the worker module statically sets globalThis.pdfjsWorker
// (the module does it itself) and is a plain import the tracer follows.
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PdfTextItem, PdfTextPage } from "./types.ts";

export type { PdfTextItem, PdfTextPage };

export type PdfTextResult =
  | { status: "ok"; pages: PdfTextPage[] }
  | { status: "needs_password"; pages: [] }
  /** `error`: pdfjs's error name only (never its message or page content), for the log. */
  | { status: "unreadable"; pages: []; error?: string };

export const SCANNED_MIN_CHARS = 40;

/** pdfjs verbosity: errors only, so page content never reaches the logs. */
const VERBOSITY_ERRORS = 0;

/** The error name when the page cap refuses a PDF (SEC-32): checked against `numPages` before any page is read. */
export const TOO_MANY_PAGES = "TooManyPages";

export async function readPdfText(bytes: Uint8Array, opts: { password?: string; maxPages?: number } = {}): Promise<PdfTextResult> {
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
    const name = errorName(err);
    return name === "PasswordException" ? { status: "needs_password", pages: [] } : { status: "unreadable", pages: [], error: name };
  }
  try {
    if (opts.maxPages !== undefined && doc.numPages > opts.maxPages) return { status: "unreadable", pages: [], error: TOO_MANY_PAGES };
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
  } catch (err) {
    return { status: "unreadable", pages: [], error: errorName(err) };
  } finally {
    await task.destroy();
  }
}

/** An error's class name, cut to a safe token; pdfjs messages can quote document bytes, so never the message. */
function errorName(err: unknown): string {
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : "unknown";
}
