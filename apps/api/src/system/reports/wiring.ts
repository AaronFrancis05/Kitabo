// B25 · The report maker over the real database, the private `reports` bucket and the PDF renderer. One builder for
// WhatsApp and the API, so both make the same file.
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseFileStore } from "../files/file-store.ts";
import type { MakeDeps } from "./make.ts";
import { createReportStore } from "./store.ts";

/** Waits for the first report: PDFKit and the fonts aren't needed to answer anything else. */
const lazyRender: MakeDeps["render"] = async (figures, made) => (await import("./pdf.ts")).renderReport(figures, made);

export const reportMaker = (db: SupabaseClient): MakeDeps => ({
  store: createReportStore(db), files: new SupabaseFileStore(db, "reports"), render: lazyRender,
});
