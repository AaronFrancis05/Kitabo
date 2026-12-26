// B25 · The report maker over the real database, the private `reports` bucket and the PDF renderer. One builder for
// WhatsApp and the API, so both make the same file.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Logger } from "../../log.ts";
import { createAiDeps } from "../ai.ts";
import { createBooksStore } from "../books/store.ts";
import type { AiEnv } from "../env.ts";
import { SupabaseFileStore } from "../files/file-store.ts";
import { PgmqQueue } from "../jobs/queue.ts";
import { AnthropicLLM, type BatchLLM } from "@kitabo/ai";
import { makeReportCommentJobs, readyComment } from "./comment.ts";
import type { MakeDeps } from "./make.ts";
import { createReportStore } from "./store.ts";

/** Waits for the first report: PDFKit and the fonts aren't needed to answer anything else. */
const lazyRender: MakeDeps["render"] = async (figures, made) => (await import("./pdf.ts")).renderReport(figures, made);

/** `comments`: REPORT_COMMENT_ENABLED. */
export const reportMaker = (db: SupabaseClient, comments: boolean): MakeDeps => ({
  store: createReportStore(db), files: new SupabaseFileStore(db, "reports"), render: lazyRender, ...(comments ? { comment: readyComment } : {}),
});

/** The comment's two jobs. Built only while REPORT_COMMENT_ENABLED is on, which needs Claude (env.ts). */
export function reportCommentJobs({ db, env, now, llm }: { db: SupabaseClient; env: AiEnv; now: () => number; llm?: BatchLLM }) {
  const books = createBooksStore(db);
  const batch = llm ?? new AnthropicLLM({ apiKey: env.ANTHROPIC_API_KEY });
  return makeReportCommentJobs({
    store: createReportStore(db), queue: new PgmqQueue(db), business: (id) => books.business(id),
    ai: (log: Logger) => ({ ...createAiDeps({ env, db, log, now }), llm: batch }),
  });
}
