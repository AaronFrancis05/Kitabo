// B20 step 11 · the production wiring for the books jobs: books.extract, wa.summary and the upload path
// of wa.ingest, over the real store, Storage, Graph media fetcher, pgmq and Messenger. Built by
// system/index.ts only; tests build the same deps with fakes (test/system/db/books-*.test.ts).
import { unavailableImageExtractor, validateCategoryPack, type AiDeps } from "@kitabo/ai";
import { ugCategories, ugQuestions } from "@kitabo/country-packs";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Logger } from "../../log.ts";
import { createAiDeps, createSpeechDeps } from "../ai.ts";
import type { AiEnv, MediaEnv, SpeechEnv, WhatsAppEnv } from "../env.ts";
import { SupabaseFileStore } from "../files/file-store.ts";
import { LIMITS } from "../files/sniff.ts";
import { PgmqQueue } from "../jobs/queue.ts";
import type { JobDefinition } from "../jobs/registry.ts";
import { MediaFetcher } from "../whatsapp/media.ts";
import { sendText, type SendDeps } from "../whatsapp/send.ts";
import type { UploadDeps } from "./ingest.ts";
import { makeBooksExtractJob, type BooksExtractDeps, type BooksNotifier, type ReadPdf } from "./jobs.ts";
import { askPassword, type PasswordDeps } from "./password.ts";
import { createBooksStore } from "./store.ts";
import { sendVoiceLanguageAsk, sendVoiceNoAmount } from "./voice.ts";
import { createReviewStore, makeWaReviewJob, type ReviewDeps } from "./review-loop.ts";
import { makeWaSummaryJob } from "./summary.ts";
import type { QuestionDeps } from "../questions/answer.ts";
import { validateQuestionPack } from "../questions/match.ts";
import { createQuestionStore } from "../questions/store.ts";
import { createReportStore } from "../reports/store.ts";
import { reportMaker } from "../reports/wiring.ts";
import { createWeeklyStore } from "../weekly/store.ts";

/** D11: sent once per business per Kampala day when the spend cap delays reading. */
export const CAP_DELAYED_COPY = "Got it. I'll finish reading these tomorrow morning.";
export const capDelayedKey = (businessId: string, day: string) => `cap:${businessId}:${day}`;

/**
 * The PDF reader, used in memory only (D2). pdfjs stays external in the Vercel bundle (D12, apps/api
 * dependencies). On Node the import waits for the first PDF; in the esbuild bundle pdf-text.ts's static
 * pdfjs import is hoisted, so it loads at cold start there (Q21: cost measured live in step 13).
 * Both read paths (books.extract and the password reply) come through here, so the page cap (SEC-32) is set once.
 */
export const lazyReadPdf: ReadPdf = async (bytes, opts) => {
  const { readPdfText } = await import("@kitabo/ai/pdf");
  return readPdfText(bytes, { ...opts, maxPages: LIMITS.pdfPages });
};

/** The owner-facing messages books.extract triggers, over sendText with fixed keys (invariant 8). */
export function makeBooksNotifier(send: SendDeps<"sendText" | "sendButtons">, password: () => PasswordDeps, log: Logger): BooksNotifier {
  return {
    async capDelayed({ businessId, waUserId, day }) {
      const out = await sendText(send, waUserId, CAP_DELAYED_COPY, capDelayedKey(businessId, day));
      if (out.result === "outside_window") log.warn("books_cap_notice_outside_window", { business_id: businessId });
    },
    async passwordNeeded({ businessId, sourceId }) {
      await askPassword(password(), { businessId, sourceId }, log);
    },
    async voiceLanguage({ businessId, waUserId, day }) {
      const out = await sendVoiceLanguageAsk(send, waUserId, day);
      if (out.result === "outside_window") log.warn("books_voice_language_outside_window", { business_id: businessId });
    },
    async voiceNoAmount({ businessId, sourceId, waUserId, heard, booked }) {
      const out = await sendVoiceNoAmount(send, waUserId, sourceId, heard, booked);
      if (out.result === "outside_window") log.warn("books_voice_no_amount_outside_window", { business_id: businessId });
    },
  };
}

export interface BooksWiringInput {
  db: SupabaseClient;
  wa: WhatsAppEnv;
  ai: AiEnv;
  /** WA_MEDIA_HOSTS; without it media can't be downloaded, so the upload path stays off (B19 parking). */
  media: MediaEnv | undefined;
  /** Sunbird settings (B22); without them voice notes are kept and wait. */
  speech?: SpeechEnv | undefined;
  /** Texts, reply buttons (B21 review questions) and the monthly report (B25). */
  send: SendDeps<"sendText" | "sendButtons" | "sendDocument">;
  /** REPORT_COMMENT_ENABLED (B25): print the month's AI comment when one is ready. */
  comments?: boolean;
  log: Logger;
  now: () => number;
}

export interface BooksWiring {
  extract: JobDefinition;
  summary: JobDefinition;
  /** wa.review (B21): the next review question for one contact. */
  review: JobDefinition;
  /** wa.ingest's upload path (D10); undefined while WA_MEDIA_HOSTS is unset. */
  uploads: UploadDeps | undefined;
}

export function buildBooksWiring(x: BooksWiringInput): BooksWiring {
  const store = createBooksStore(x.db);
  const files = new SupabaseFileStore(x.db);
  const queue = new PgmqQueue(x.db);
  const { speech } = x;
  const pack = validateCategoryPack(ugCategories);
  const reports = createReportStore(x.db);
  const questions: QuestionDeps = {
    store: createQuestionStore(x.db), business: (id) => store.business(id), send: x.send, now: x.now,
    pack: validateQuestionPack(ugQuestions), categories: pack,
    reports: { sender: (u, inbound) => reports.sender(u, inbound), make: reportMaker(x.db, x.comments ?? false), send: x.send },
  };
  const extractDeps: BooksExtractDeps = {
    store, files, queue, questions,
    // Built per job so usage and cap logs carry the job's logger (source_id).
    ai: (log): AiDeps => createAiDeps({ env: x.ai, db: x.db, log, now: x.now }),
    speech: speech && ((log) => createSpeechDeps({ env: x.ai, db: x.db, log, now: x.now, speech })),
    imageExtractor: unavailableImageExtractor, // D4: B14 brings the real one
    readPdf: lazyReadPdf,
    notify: makeBooksNotifier(x.send, () => password, x.log),
    now: x.now,
    pepper: x.wa.PHONE_HASH_PEPPER,
  };
  const password: PasswordDeps = { books: extractDeps, send: x.send };
  const review: ReviewDeps = { store: createReviewStore(x.db), send: x.send, queue, pack };
  const uploads: UploadDeps | undefined = x.media
    ? {
        store, files, queue, send: x.send, password, review, questions,
        weekly: { store: createWeeklyStore(x.db), review, send: x.send },
        voice: speech !== undefined, // D7: without Sunbird, voice notes are kept as before
        media: new MediaFetcher({ accessToken: x.wa.WHATSAPP_ACCESS_TOKEN, graphVersion: x.wa.WHATSAPP_GRAPH_VERSION, allowedHosts: x.media.WA_MEDIA_HOSTS }),
      }
    : undefined;
  return {
    extract: makeBooksExtractJob(extractDeps),
    summary: makeWaSummaryJob({ store, send: x.send, review }),
    review: makeWaReviewJob(review),
    uploads,
  };
}
