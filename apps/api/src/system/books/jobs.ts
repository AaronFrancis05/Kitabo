// B20 step 7 · `books.extract {source_id}` (queue `extract`, plan flow steps 2–3).
// The business comes from the source row, never from the payload (SEC-26). Idempotent by the source's
// status (invariant 8): stored → extracting is a compare-and-set; a rerun that finds `extracting` resumes
// from the stored bytes, and `books_write_batch` answers `already` once the source is extracted.
// D11: a spend cap becomes a Defer to the next 00:00 Kampala + jitter (ADR-0013, never dropped) and the
// owner hears once per business per day. Nothing here logs bytes, page text or message bodies (SEC-14).
import {
  CapReached, EMPTY_HISTORY, imageWaitReason, SpeechToTextError, transcribeWithCaps, validateCategoryPack, VOICE_LLM_EXTRACTOR, validateCategoryRules, validateReviewPolicy,
  validateSmsPatterns, type AiDeps, type CategoryDef, type ImageExtractor, type PdfTextPage, type SpeechDeps,
  type VoiceLanguage,
} from "@kitabo/ai";
import { currencies, ugCategories, ugCategoryRules, ugRetention, ugReviewPolicy, ugSmsPatterns } from "@kitabo/country-packs";
import { businessDate, type Kind } from "@kitabo/domain";
import { z } from "zod";
import type { Logger } from "../../log.ts";
import type { FileStore } from "../files/file-store.ts";
import { checkVoiceNote } from "../files/sniff.ts";
import { MAX_READS } from "../jobs/backoff.ts";
import type { Queue } from "../jobs/queue.ts";
import { BOOKS_EXTRACT, BooksExtractPayload, Defer, defineJob, WA_SUMMARY, type JobDefinition } from "../jobs/registry.ts";
import { answerQuestion, isLabelled, replyToLabel, type Asker, type QuestionDeps } from "../questions/answer.ts";
import { extractSource, type SourceInput } from "./extract.ts";
import { planBooks, retentionDeleteAfter, type BooksContext, type BooksPlan } from "./plan.ts";
import { routeSource } from "./route.ts";
import { toBusinessRules } from "./rules.ts";
import type { BooksStore, SourceLink, SourceRow } from "./store.ts";
import { SUMMARY_QUIET_S } from "./summary.ts";

/** The reply batches after this quiet period (D5); the summary job waits for the same. */
export const SUMMARY_DELAY_S = SUMMARY_QUIET_S;

/**
 * What readPdfText answers; injected so the job never loads pdfjs itself (tests pass page fixtures).
 * A wrong password answers `needs_password` like no password. The password is used in memory only (D2).
 */
export type ReadPdf = (bytes: Uint8Array, opts?: { password?: string }) => Promise<{ status: "ok" | "needs_password" | "unreadable"; pages: PdfTextPage[]; error?: string }>;

/** Owner-facing messages this job triggers. Sent with fixed keys, so a rerun never sends twice. */
export interface BooksNotifier {
  /** D11: "Got it. I'll finish reading these tomorrow morning." Key `cap:<business_id>:<YYYY-MM-DD>`. */
  capDelayed(x: { businessId: string; waUserId: string; day: string }): Promise<void>;
  /** D2: the source is needs_password: ask the owner (password.ts askPassword). Safe to call twice. */
  passwordNeeded(x: { businessId: string; sourceId: string; waUserId: string }): Promise<void>;
  /** B22 D1: the language buttons. Key `vl:<wa_user_id>:<YYYY-MM-DD>` (voice.ts), so a burst of notes asks once a day. */
  voiceLanguage(x: { businessId: string; waUserId: string; day: string }): Promise<void>;
  /** B22 D2: what was heard, and "please type the amount". Key `vn:<source_id>`. `heard` is already cleaned (plan.ts). */
  voiceNoAmount(x: { businessId: string; sourceId: string; waUserId: string; heard: readonly string[]; booked: boolean }): Promise<void>;
}

export interface BooksExtractDeps {
  store: BooksStore;
  files: FileStore;
  queue: Pick<Queue, "send">;
  /** packages/ai deps for this job, built with the job's logger (caps, usage, provider). */
  ai: (log: Logger) => AiDeps;
  /** B22: speech-to-text, built like `ai`. Undefined without the Sunbird key: voice notes wait (D7). */
  speech?: ((log: Logger) => SpeechDeps) | undefined;
  /** B31: answers to spoken questions, and replies to messages that aren't records. Without it, the summary replies. */
  questions?: QuestionDeps | undefined;
  imageExtractor: ImageExtractor;
  readPdf: ReadPdf;
  notify: BooksNotifier;
  now: () => number;
  /** PHONE_HASH_PEPPER, for counterparty keys (B21 D6). */
  pepper: string;
}

// ---------------------------------------------------------------- the UG pack, validated once

const ugPack = (() => {
  const pack = validateCategoryPack(ugCategories);
  const sms = validateSmsPatterns(ugSmsPatterns);
  return {
    pack, policy: validateReviewPolicy(ugReviewPolicy),
    countryRules: validateCategoryRules(ugCategoryRules, pack, sms.patterns.map((p) => p.id)),
  };
})();

/** D7: a text source's stored object. */
const TextObject = z.object({ wa_message_id: z.string().min(1), received_at: z.string(), body: z.string().max(4096) }).strict();

export class BooksJobError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`books.extract: ${code}`);
    this.name = "BooksJobError";
    this.code = code;
  }
}

function currencyExponent(code: string): number {
  const c = (currencies as ReadonlyArray<{ code: string; exponent: number }>).find((x) => x.code === code);
  if (!c) throw new BooksJobError("unknown_currency");
  return c.exponent;
}

const TERMINAL = new Set(["extracted", "duplicate", "failed", "purged"]);

export function makeBooksExtractJob(deps: BooksExtractDeps): JobDefinition {
  return defineJob({
    type: BOOKS_EXTRACT,
    queue: "extract",
    payload: BooksExtractPayload,
    handle: async ({ source_id }, jctx) => {
      const log = jctx.log.child({ source_id });
      try {
        return await extractJob(deps, source_id, jctx, log);
      } catch (err) {
        // Step 13a: on the last read the drain dead-letters this job. Fail the source first, so it
        // can't hold the one batched reply (D5) and the owner hears it couldn't be read. Then rethrow:
        // the job still goes to job_failures and the admin alert.
        if (err instanceof Defer || jctx.readCt < MAX_READS) throw err;
        await giveUp(deps, source_id, log).catch((e: unknown) => {
          log.warn("books_give_up_failed", { error: e instanceof Error ? e.name : "unknown" });
        });
        throw err;
      }
    },
  });
}

/** The extract job's body for one read; the handler above adds the last-read give-up. */
async function extractJob(
  deps: BooksExtractDeps, source_id: string, jctx: { queue: string; msgId: number }, log: Logger,
): Promise<void | Defer> {
  const src = await deps.store.source(source_id);
  if (src === null) {
    log.warn("books_source_missing");
    return;
  }
  // needs_password goes on: a run that moved it and then died before asking asks again (the ask is
  // idempotent, its reply key fixed). The bytes are still locked, so it never gets past the read.
  if (TERMINAL.has(src.status)) {
    log.info("books_source_done", { status: src.status });
    return;
  }
  // Ingest creates `received`, uploads, then moves it to `stored`: a job that runs first retries.
  if (src.status === "received") throw new BooksJobError("source_not_stored");

  const biz = src.business_id; // SEC-26: from the row
  const link = await deps.store.link(src.id);
  const ai = deps.ai(log);
  const route = routeSource({ kind: src.kind, mime: src.mime });

  // ---- waiting kinds stay `stored` (D4): no bytes read, no call. A voice note waits while no Sunbird key
  // is set (B22 D7), or when no contact sent it, since the language is saved per contact (D1).
  const voiceReady = route === "voice" && deps.speech !== undefined && link !== null;
  if ((route === "voice" && !voiceReady) || (route === "image" && imageWaitReason(ai.llm, deps.imageExtractor) !== null)) {
    await deps.store.finish(biz, src.id, route === "voice" ? "voice_model" : "image_model", false);
    // The batched reply says it was kept and waits for its reader (D4, D5).
    if (link) await deps.queue.send("notify", WA_SUMMARY, { business_id: biz }, SUMMARY_DELAY_S);
    log.info("books_waiting", { route });
    return;
  }

  // ---- B22 D1: no saved language → ask once that day; the note stays `stored` and waits for the answer.
  let language: VoiceLanguage | null = null;
  if (voiceReady && link) {
    language = await deps.store.voiceLanguage(link.wa_user_id);
    if (language === null) {
      const business = await deps.store.business(biz);
      const day = businessDate(new Date(deps.now()), business.timezone);
      await deps.notify.voiceLanguage({ businessId: biz, waUserId: link.wa_user_id, day });
      // Summarised: the question was this note's reply, so other uploads' replies aren't held up.
      await deps.store.finish(biz, src.id, "voice_language", true);
      log.info("books_voice_language_asked");
      // Race (s77): an answer saved between the check above and this finish reopened the link first,
      // and the finish closed it again. Read once more; if a language is now saved, reopen and queue.
      const late = await deps.store.voiceLanguage(link.wa_user_id);
      if (late !== null) {
        const reopened = await deps.store.voiceLanguageSet(link.wa_user_id, late);
        for (const id of reopened) await deps.queue.send("extract", BOOKS_EXTRACT, { source_id: id });
        log.info("books_voice_language_late", { queued: reopened.length });
      }
      return;
    }
    // s82: a retry reads the contact's language again, which may have changed since the first attempt.
    // The note keeps the language of its first read, so the same clip is never sent in two languages.
    language = (await deps.store.voiceLanguagePin(src.id, language)) ?? language;
  }

  if (src.storage_path === null) throw new BooksJobError("no_storage_path");
  const bytes = await deps.files.get(src.storage_path);

  // ---- read the input. A locked PDF is found before any move (plan flow step 2).
  let input: ReadInput;
  let receivedAt = new Date(src.created_at).toISOString();
  let unreadable: string | null = null;
  if (route === "pdf") {
    const read = await deps.readPdf(bytes);
    if (read.status === "needs_password") {
      const locked = src.status === "needs_password" || (src.status === "stored" && (await deps.store.move(biz, src.id, "stored", "needs_password", null)));
      if (locked && link) {
        await deps.notify.passwordNeeded({ businessId: biz, sourceId: src.id, waUserId: link.wa_user_id });
      }
      log.info("books_needs_password");
      return;
    }
    if (src.status === "needs_password") {
      // Opened without a password after all (another reader, or a test stub): only the password path moves it on.
      log.info("books_needs_password");
      return;
    }
    if (read.status === "unreadable") {
      unreadable = "pdf_unreadable";
      log.info("books_pdf_unreadable", { pdf_error: read.error ?? "unknown" }); // the error class name only
    }
    input = { route: "pdf", pages: read.pages, bytes };
  } else if (route === "text") {
    const obj = TextObject.safeParse(safeJson(bytes));
    if (!obj.success) throw new BooksJobError("text_object_shape");
    receivedAt = new Date(obj.data.received_at).toISOString();
    input = { route: "text", message: obj.data.body };
  } else if (route === "voice" && language !== null) {
    // Checked again here, not only on arrival: the length is what Sunbird is paid for (D8, D9).
    const note = checkVoiceNote(bytes);
    if (note.ok) {
      input = { route: "voice_audio", bytes, durationMs: note.durationMs, language };
    } else {
      input = { route: "voice" };
      unreadable = note.reason;
    }
  } else {
    // `unsupported`, or an image once an extractor is ready (B14 adds its sniffed size).
    input = { route: "voice" };
    unreadable = route === "unsupported" ? "unsupported_type" : "image_path_not_built";
  }

  return extractRead(deps, src, link, input, receivedAt, unreadable, log, { queue: jctx.queue, msgId: jctx.msgId });
}

/** The job's identity, recorded with every AI call and proof (packages/ai). */
export type JobRef = { queue: string; msgId: number };

/**
 * What extractRead reads. B22: `voice_audio` is transcribed after the stored → extracting move, so two
 * runs never both pay Sunbird for one note, and inside the cap handling (invariant 15).
 */
type ReadInput = SourceInput | { route: "voice_audio"; bytes: Uint8Array; durationMs: number; language: VoiceLanguage };

/**
 * D2: a locked PDF opened with the owner's password, run inside the ingest job on the pages in memory.
 * The source must be `stored` (the caller moved it from needs_password). A file whose pages are all
 * scanned can't go to the scan reader, which needs the unlocked bytes, so it fails as `locked_scan`.
 * Returns a Defer when a cap stopped it; the caller decides what that means without a password.
 */
export async function extractUnlocked(
  deps: BooksExtractDeps, sourceId: string, pages: readonly PdfTextPage[], log: Logger, job: JobRef,
): Promise<void | Defer> {
  const src = await deps.store.source(sourceId);
  if (src === null || (src.status !== "stored" && src.status !== "extracting")) {
    log.info("books_unlocked_skipped", { status: src?.status ?? "gone" });
    return;
  }
  const link = await deps.store.link(src.id);
  const scanned = pages.length === 0 || pages.every((p) => p.scanned);
  const input: SourceInput = { route: "pdf", pages, bytes: new Uint8Array(0) };
  return extractRead(deps, src, link, input, new Date(src.created_at).toISOString(), scanned ? "locked_scan" : null, log, job);
}

/**
 * Plan flow steps 2–3 after the input is read: stored → extracting (CAS) → extract → plan → write →
 * the batched reply and activation. Shared by books.extract and the password path, which reads a
 * locked PDF in memory and must never queue it (D2).
 */
async function extractRead(
  deps: BooksExtractDeps, src: SourceRow, link: SourceLink | null, input: ReadInput, receivedAt: string,
  unreadable: string | null, log: Logger, job: JobRef,
): Promise<void | Defer> {
  const biz = src.business_id;
  const ai = deps.ai(log);
  // ---- stored → extracting (CAS). Losing the race to another run: resume only if it is still extracting.
  if (src.status === "stored" && !(await deps.store.move(biz, src.id, "stored", "extracting", null))) {
    const again = await deps.store.source(src.id);
    if (again?.status !== "extracting") {
      log.info("books_source_moved_elsewhere", { status: again?.status ?? "gone" });
      return;
    }
  }

  if (unreadable !== null) {
    await failSource(deps, src, unreadable);
    // D5: the batched reply tells the owner it couldn't be read (found live in s63: it was silent).
    if (link) await deps.queue.send("notify", WA_SUMMARY, { business_id: biz }, SUMMARY_DELAY_S);
    log.info("books_failed", { reason: unreadable });
    return;
  }

  const business = await deps.store.business(biz);
  if (business.country_pack !== "ug") throw new BooksJobError("unsupported_country_pack");
  const [accounts, cats, ruleRows] = await Promise.all([deps.store.accounts(biz), deps.store.categories(biz), deps.store.rules(biz)]);
  // B21: the owner's learned rules run first (aip §6 stage 1); a row the categoriser can't use is skipped.
  const learned = toBusinessRules(ruleRows, cats);
  if (learned.skipped > 0) log.warn("books_rules_skipped", { skipped: learned.skipped, total: ruleRows.length });
  const categories: CategoryDef[] = cats.length > 0
    ? cats.map((c) => ({ code: c.code, allowed_kinds: c.allowed_kinds as Kind[], archived: c.archived_at !== null }))
    : ugPack.pack.categories;
  const bctx: BooksContext = {
    businessId: biz, sourceId: src.id, job, currency: business.base_currency, timeZone: business.timezone, receivedAt,
    accounts, categoryIds: new Map(cats.filter((c) => c.archived_at === null).map((c) => [c.code, c.id])),
    customCategories: cats.filter((c) => c.is_custom && c.archived_at === null).map((c) => ({ code: c.code, name: c.name_en })),
    // Own-account keys and history arrive later (B24 follow-ups); empty is the conservative side.
    rules: { categories, pack: ugPack.pack, countryRules: ugPack.countryRules, businessRules: learned.rules, ownAccountKeys: [] },
    history: EMPTY_HISTORY, policy: ugPack.policy, pepper: deps.pepper,
  };

  // ---- extract → plan. A cap anywhere in here defers the whole job (D11).
  let plan: BooksPlan;
  try {
    let read: SourceInput;
    if (input.route === "voice_audio") {
      const heard = await hear(deps, src, input, job, log);
      if (typeof heard === "string") {
        await failSource(deps, src, heard);
        if (link) await deps.queue.send("notify", WA_SUMMARY, { business_id: biz }, SUMMARY_DELAY_S);
        log.info("books_failed", { reason: heard });
        return;
      }
      // B31 D8: a spoken question is answered from the transcript, before any model call.
      const asker = deps.questions && (await askerOf(deps, src.id, link));
      if (deps.questions && asker && heard.route === "voice_transcript" && (await answerQuestion(deps.questions, asker, heard.transcript.text, log)) !== null) {
        await closeAnswered(deps, src, business.timezone);
        log.info("books_question_answered");
        return;
      }
      read = heard;
    } else {
      read = input;
    }
    const extracted = await extractSource(read, {
      businessId: biz, sourceId: src.id, job, currency: business.base_currency,
      currencyExponent: currencyExponent(business.base_currency), receivedAt, timeZone: business.timezone, prior: null,
    }, { ai, imageExtractor: deps.imageExtractor });
    plan = await planBooks(extracted, bctx, { ai, loadExisting: (q) => deps.store.loadExisting(biz, q) });
  } catch (err) {
    if (!(err instanceof CapReached)) throw err;
    const to = await stillLinked(deps, src.id, link);
    if (to) {
      const day = businessDate(new Date(deps.now()), business.timezone);
      await deps.notify.capDelayed({ businessId: biz, waUserId: to.wa_user_id, day });
    }
    log.info("books_cap_deferred", { scope: err.scope });
    return new Defer({ untilMs: err.untilMs });
  }

  // B31 D9: not a record. The owner gets a reply that says what Kitabo can do, not "found no payments".
  if (deps.questions && plan.outcome === "not_bookkeeping" && isLabelled(plan.reason)) {
    const asker = await askerOf(deps, src.id, link);
    if (asker) {
      await replyToLabel(deps.questions, asker, plan.reason, log);
      await closeAnswered(deps, src, business.timezone);
      await deps.store.activate(asker.waUserId); // D10, as for any text that was read
      return;
    }
  }

  const extracted = plan.outcome !== "unreadable" && plan.outcome !== "waiting";
  const isVoice = input.route === "voice_audio";
  const to = await stillLinked(deps, src.id, link);
  if (isVoice && plan.unpriced.length > 0 && to) {
    // D2: nothing is guessed. The owner hears what was heard and types the amount; the note's reply is this.
    await deps.notify.voiceNoAmount({ businessId: biz, sourceId: src.id, waUserId: to.wa_user_id, heard: plan.unpriced, booked: extracted });
  }
  if (!extracted && isVoice && plan.reason === "no_amount" && plan.unpriced.length > 0) {
    // Heard, but no amount: failed for the team's review, already answered, so the summary stays quiet about it.
    await deps.store.move(biz, src.id, "extracting", "failed", "voice_no_amount");
    await deps.store.finish(biz, src.id, null, to !== null);
    log.info("books_failed", { reason: "voice_no_amount", skipped: plan.counts.skipped_no_amount });
  } else if (!extracted) {
    // A source no reader can use goes to the team's review with its reason (aip §7.3).
    await failSource(deps, src, plan.reason ?? plan.outcome);
    log.info("books_failed", { reason: plan.reason ?? plan.outcome });
  } else {
    const retention = retentionDeleteAfter(new Date(deps.now()), business.timezone, ugRetention.raw_upload_days);
    const out = await deps.store.writeBatch(biz, src.id, plan.ops, retention);
    log.info("books_written", {
      outcome: plan.outcome, already: out.already, inserted: out.inserted, attached: out.attached,
      confirmed: plan.counts.confirmed, needs_review: plan.counts.needs_review, reconciled: plan.reconciled,
    });
  }

  if (to) {
    // D5: one reply per business, after the uploads go quiet. D10: the first read source activates.
    await deps.queue.send("notify", WA_SUMMARY, { business_id: biz }, SUMMARY_DELAY_S);
    if (extracted) await deps.store.activate(to.wa_user_id);
  }
}

async function askerOf(deps: BooksExtractDeps, sourceId: string, link: SourceLink | null): Promise<Asker | null> {
  const to = await stillLinked(deps, sourceId, link);
  return to && { waUserId: to.wa_user_id, inboundId: to.inbound_id, businessId: to.business_id };
}

/**
 * B31: closes a source that was answered and holds no payment. Finished as told first, so the summary stays quiet
 * about it whatever happens next; then extracted with no rows. Both are safe to repeat after a crash (invariant 8).
 */
async function closeAnswered(deps: BooksExtractDeps, src: SourceRow, timeZone: string): Promise<void> {
  await deps.store.finish(src.business_id, src.id, null, true);
  await deps.store.writeBatch(src.business_id, src.id, [], retentionDeleteAfter(new Date(deps.now()), timeZone, ugRetention.raw_upload_days));
}

/** Reading takes a while: a number disconnected meanwhile (B23) gets nothing more about the shop. */
async function stillLinked(deps: BooksExtractDeps, sourceId: string, link: SourceLink | null): Promise<SourceLink | null> {
  return link && (await deps.store.link(sourceId));
}

/**
 * B22: one voice note → its transcript, or the reason it can't be heard. A cap reached throws CapReached
 * (the caller defers). A retryable Sunbird failure throws, so the drain backs off; after the last read
 * giveUp fails the source and the owner hears "couldn't hear" (TB8). A failure that would repeat is final.
 */
async function hear(
  deps: BooksExtractDeps, src: SourceRow, input: Extract<ReadInput, { route: "voice_audio" }>, job: JobRef, log: Logger,
): Promise<SourceInput | string> {
  if (!deps.speech) throw new BooksJobError("speech_not_configured");
  try {
    const transcript = await transcribeWithCaps(deps.speech(log), {
      bytes: input.bytes, mime: "audio/ogg", language: input.language, durationMs: input.durationMs,
    }, { businessId: src.business_id, sourceId: src.id, job, extractorVersion: `${VOICE_LLM_EXTRACTOR.id}@${VOICE_LLM_EXTRACTOR.version}` });
    if (transcript.text.trim() === "") return "no_speech";
    return { route: "voice_transcript", transcript, durationMs: input.durationMs };
  } catch (err) {
    if (err instanceof SpeechToTextError && !err.retryable) {
      log.warn("books_speech_refused", { error_class: err.errorClass, status: err.status }); // no body (SEC-14)
      return `speech_${err.errorClass}`;
    }
    throw err;
  }
}

/** The reason a source records when its extract job ran out of reads (step 13a). */
export const EXTRACT_ERROR = "extract_error";

/**
 * Step 13a: the extract job's last read failed. A source still being read moves to `failed` with
 * `extract_error` (stored goes through extracting, the only way into failed, flows §10), its link is
 * finished, and the batched reply is queued so this source no longer holds it (D5). A source already
 * terminal, waiting for a password or never stored (`received`: ingest's job owns it) is left alone.
 */
export async function giveUp(deps: BooksExtractDeps, sourceId: string, log: Logger): Promise<void> {
  const src = await deps.store.source(sourceId);
  if (src === null || (src.status !== "stored" && src.status !== "extracting")) {
    log.info("books_give_up_skipped", { status: src?.status ?? "gone" });
    return;
  }
  if (src.status === "stored") await deps.store.move(src.business_id, src.id, "stored", "extracting", null);
  await failSource(deps, src, EXTRACT_ERROR);
  if (await deps.store.link(src.id)) {
    await deps.queue.send("notify", WA_SUMMARY, { business_id: src.business_id }, SUMMARY_DELAY_S);
  }
  log.warn("books_failed", { reason: EXTRACT_ERROR });
}

async function failSource(deps: BooksExtractDeps, src: SourceRow, reason: string): Promise<void> {
  await deps.store.move(src.business_id, src.id, "extracting", "failed", reason.slice(0, 200));
  await deps.store.finish(src.business_id, src.id, null, false);
}

function safeJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}
