// B20 step 8 · An upload from an onboarded contact (plan flow step 1, D7, D9, D10). For one stored inbound
// message whose contact is in first_upload/active: read the file (Graph media → allowlisted download,
// media.ts) or build the D7 text object → check it (sniff.ts, SEC-32) → `source_create` (a duplicate
// is answered here: "I already have this file"; a statement may also set its wallet's start, Q110) → upload to `<business_id>/<uuid>.<ext>` → received →
// stored → queue `books.extract {source_id}`. Safe to run twice (invariant 8): `source_create` returns
// the same source for the same inbound row, the upload is skipped once the object holds these bytes,
// the move is compare-and-set, the job is keyed by the source, and replies have fixed keys.
// SEC-26: the business comes from the contact's onboarding row, and `source_create` checks it again
// against the verified BSUID. Nothing here logs bytes, bodies, media ids or URLs (SEC-14).
import { createHash } from "node:crypto";
import { isPackSms, validateSmsPatterns } from "@kitabo/ai";
import { ugSmsPatterns } from "@kitabo/country-packs";
import type { Logger } from "../../log.ts";
import { FileStoreError, sourcePath, type FileStore } from "../files/file-store.ts";
import { checkUpload, checkVoiceNote, LIMITS, type FileClass } from "../files/sniff.ts";
import type { Queue } from "../jobs/queue.ts";
import { BOOKS_EXTRACT } from "../jobs/registry.ts";
import { MediaError, type DownloadedMedia } from "../whatsapp/media.ts";
import { sendText, type SendDeps } from "../whatsapp/send.ts";
import { MEDIA_TYPES } from "../whatsapp/onboarding/input.ts";
import type { InboundRow } from "../whatsapp/onboarding/store.ts";
import { answerWeekly, type WeeklyReplyDeps, type WeeklyReplyOutcome } from "../weekly/replies.ts";
import type { JobRef } from "./jobs.ts";
import { answerPassword, type PasswordDeps, type PasswordOutcome } from "./password.ts";
import { answerReview, type ReviewDeps, type ReviewOutcome } from "./review-loop.ts";
import { answerQuestion, type AnswerOutcome, type QuestionDeps } from "../questions/answer.ts";
import { shortDate } from "./review.ts";
import type { SourceKind } from "./route.ts";
import type { BooksStore } from "./store.ts";
import { voiceLanguageAnswer, voiceLanguageSavedKey, voiceLanguageSavedText, type VoiceLanguage } from "./voice.ts";

/** Owner-facing replies of the upload path, each under 600 characters (product rule). */
export const UPLOAD_COPY = {
  duplicate: "I already have this file, so I haven't added anything again.",
  /** Q110: the wallet has no starting balance and this statement can't give one. */
  duplicateNoStart: "I already have this file, so I haven't added anything again. It can't tell me how much you started with. Please send your newest statement.",
  unsupported: "I can't read this kind of file. Please send a statement PDF, a photo of a receipt, or forward the MoMo SMS.",
  tooLarge: "This file is too big for me. Please send a PDF under 10 MB or a photo under 5 MB.",
  tooLong: "That message is too long for me. Please send one payment per message.",
  notDownloaded: "I couldn't download this file. Please send it again.",
  voiceTooLong: "That voice note is too long for me. Please keep it under 2 minutes.",
  voiceOther: "I can only listen to WhatsApp voice notes. Please record one here, or type it.",
} as const;
type CopyKey = keyof typeof UPLOAD_COPY;

const WALLET: Record<string, string> = { mtn_momo: "MTN", airtel_money: "Airtel" };
/** Q110: the resent statement set the wallet's starting balance. No amount: staff send files but may not see reports. */
export const startSetText = (provider: string | null, date: string): string =>
  `I already have this file, so I haven't added its payments again. But I now know your ${WALLET[provider ?? ""] ?? "wallet's"} starting balance, from ${shortDate(date)}. Your reports will use it.`;

/** The reply key of an upload message: one reply per inbound row, by row id (as B19's `ob:` keys). */
export const uploadReplyKey = (inboundId: string) => `up:${inboundId}:0`;

export interface UploadDeps {
  store: Pick<BooksStore, "create" | "source" | "startFromResent" | "move" | "voiceLanguage" | "voiceLanguageSet">;
  files: FileStore;
  /** MediaFetcher in production; tests pass a fake that returns bytes. */
  media: { fetch(mediaId: string): Promise<DownloadedMedia> };
  queue: Pick<Queue, "send">;
  send: SendDeps<"sendText">;
  /** D2: answers to the password question. Without it, every text is booked as a line. */
  password?: PasswordDeps;
  /** B21: answers to review questions (taps, or text that answers the open one). Without it, none are read. */
  review?: ReviewDeps;
  /** B31: answers to typed questions about the books, and the monthly report (B25). Without it, they are read like any other text. */
  questions?: QuestionDeps;
  /** B24: STOP, START and the Monday summary's button. Without it, they are ordinary messages. */
  weekly?: WeeklyReplyDeps;
  /** B22 D7: Sunbird is set, so audio must be an OGG/Opus voice note under 2 minutes, and language answers are read (step 9). Off: audio is kept as before. */
  voice?: boolean;
}

export type UploadOutcome =
  | { upload: "queued"; source_id: string }
  | { upload: "duplicate"; source_id: string }
  | { upload: "refused"; reason: string }
  | { upload: "password"; result: PasswordOutcome }
  | { upload: "review"; result: ReviewOutcome }
  | { upload: "weekly"; result: WeeklyReplyOutcome }
  | { upload: "voice_language"; language: VoiceLanguage; queued: number }
  | { upload: "question"; result: AnswerOutcome }
  | { upload: "ignored" };

/** What the inbound row becomes after the upload path ran. */
export const inboundAfter = (o: UploadOutcome): "processed" | "failed" => (o.upload === "refused" ? "failed" : "processed");

const smsPack = validateSmsPatterns(ugSmsPatterns);

const KIND_OF: Record<FileClass, SourceKind> = {
  // Which provider printed a PDF is found when it is read (route.ts), not here; the matcher treats every
  // statement kind alike (store.ts dedupeSourceKind). `momo_statement` = a mobile-money statement.
  pdf: "momo_statement",
  image: "receipt_image",
  audio: "voice_note",
};

const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

interface Prepared {
  kind: SourceKind;
  mime: string;
  ext: string;
  bytes: Uint8Array;
  sha256: string;
}

type Prep = { ok: true; file: Prepared } | { ok: false; refuse: CopyKey; reason: string } | { ok: false; ignore: true };

const bodyOf = (msg: InboundRow): string | null => {
  const body = obj(obj(msg.payload)?.text)?.body;
  return typeof body === "string" ? body : null;
};

/** D7: a text message → its stored object `{wa_message_id, received_at, body}`, unique per message. */
function prepareText(msg: InboundRow): Prep {
  const body = bodyOf(msg);
  if (body === null || body.trim().length === 0) return { ok: false, ignore: true };
  if (new TextEncoder().encode(body).length > LIMITS.textBytes) return { ok: false, refuse: "tooLong", reason: "text_too_long" };
  const receivedAt = msg.sent_at ?? null;
  if (receivedAt === null) return { ok: false, refuse: "unsupported", reason: "text_no_time" };
  const json = JSON.stringify({ wa_message_id: msg.wa_message_id, received_at: new Date(receivedAt).toISOString(), body });
  const bytes = new TextEncoder().encode(json);
  return {
    ok: true,
    file: { kind: isPackSms(body, smsPack) ? "sms_forward" : "text_message", mime: "application/json", ext: "json", bytes, sha256: sha256(bytes) },
  };
}

/** D9: a media message → downloaded, checked bytes. Transient failures throw, so the job retries. */
async function prepareMedia(deps: UploadDeps, msg: InboundRow): Promise<Prep> {
  const id = obj(obj(msg.payload)?.[msg.type])?.id;
  if (typeof id !== "string") return { ok: false, refuse: "notDownloaded", reason: "no_media_id" };
  let media: DownloadedMedia;
  try {
    media = await deps.media.fetch(id);
  } catch (err) {
    if (!(err instanceof MediaError)) throw err;
    switch (err.reason) {
      case "graph_error": case "download_error": case "unauthorized": case "expired":
        throw err; // retry with backoff; a media id lives 7 days (V93)
      case "unsupported_type":
        return { ok: false, refuse: "unsupported", reason: `media_${err.reason}` };
      case "too_large":
        return { ok: false, refuse: "tooLarge", reason: `media_${err.reason}` };
      default:
        // SEC-08 refusals and bad shapes: never retried, never read.
        return { ok: false, refuse: "notDownloaded", reason: `media_${err.reason}` };
    }
  }
  const check = checkUpload(media.bytes, media.declaredMime);
  if (!check.ok) return { ok: false, refuse: check.reason === "too_large" || check.reason === "too_many_pixels" ? "tooLarge" : "unsupported", reason: `sniff_${check.reason}` };
  if (check.file.class === "audio" && deps.voice) {
    // D9: other audio is never stored or sent out; the job checks the length again before Sunbird.
    const note = checkVoiceNote(media.bytes);
    if (!note.ok) return { ok: false, refuse: note.reason === "voice_too_long" ? "voiceTooLong" : "voiceOther", reason: `sniff_${note.reason}` };
  }
  return { ok: true, file: { kind: KIND_OF[check.file.class], mime: check.file.mime, ext: check.file.ext, bytes: media.bytes, sha256: media.sha256 } };
}

async function reply(deps: UploadDeps, msg: InboundRow, text: string, log: Logger): Promise<void> {
  const out = await sendText(deps.send, msg.wa_user_id, text, uploadReplyKey(msg.id));
  if (out.result === "outside_window") log.warn("books_upload_outside_window", { inbound_id: msg.id });
}

/** Puts the bytes at the planned path, unless an earlier run already did (same bytes → done). */
async function putOnce(files: FileStore, path: string, f: Prepared): Promise<void> {
  try {
    await files.put(path, f.bytes, f.mime);
  } catch (err) {
    if (!(err instanceof FileStoreError)) throw err;
    let held: Uint8Array;
    try {
      held = await files.get(path);
    } catch {
      throw err; // the upload really failed: retry
    }
    if (sha256(held) !== f.sha256) throw err;
  }
}

/**
 * B22 step 9 (plan flow step 3): saves the language and queues the contact's waiting notes. The tenant
 * comes from the contact's links in SQL (SEC-26), never from the tap. Safe to repeat: a note already
 * read isn't returned, one still `stored` is queued again and the extract job's compare-and-set lets one
 * read win (invariant 8). Null: this message is no language answer.
 */
async function answerVoiceLanguage(deps: UploadDeps, msg: InboundRow, log: Logger): Promise<UploadOutcome | null> {
  const ans = voiceLanguageAnswer(msg);
  if (ans === null) return null;
  const before = await deps.store.voiceLanguage(msg.wa_user_id);
  if (ans.needsUnset && before !== null) return null; // a bare "English" after it was saved is a book line
  const sources = await deps.store.voiceLanguageSet(msg.wa_user_id, ans.language);
  for (const id of sources) await deps.queue.send("extract", BOOKS_EXTRACT, { source_id: id });
  // Notes reopened: the summary of what was heard is the reply. None and a change: say it was saved.
  if (sources.length === 0 && before !== ans.language) {
    const out = await sendText(deps.send, msg.wa_user_id, voiceLanguageSavedText(ans.language), voiceLanguageSavedKey(msg.id));
    if (out.result === "outside_window") log.warn("books_voice_language_outside_window", { inbound_id: msg.id });
  }
  log.info("books_voice_language_saved", { language: ans.language, queued: sources.length, changed: before !== ans.language });
  return { upload: "voice_language", language: ans.language, queued: sources.length };
}

/**
 * Routes one inbound message of an onboarded contact into the books. `businessId` is the contact's
 * upload business from the onboarding row (SEC-26); the SQL checks it again.
 */
export async function routeUpload(
  deps: UploadDeps, msg: InboundRow, businessId: string, log: Logger, job: JobRef = { queue: "ingest", msgId: 0 },
): Promise<UploadOutcome> {
  const l = log.child({ inbound_id: msg.id });
  // B24: first, so STOP works even while a question is open (SEC-48).
  if (deps.weekly) {
    const answered = await answerWeekly(deps.weekly, msg, businessId, l);
    if (answered !== null) return { upload: "weekly", result: answered };
  }
  // D2: while a password question is pending, the contact's next text is the answer, never a book line.
  if (msg.type === "text" && deps.password) {
    const pending = await deps.password.books.store.passwordGet(msg.wa_user_id);
    if (pending !== null) return { upload: "password", result: await answerPassword(deps.password, msg, pending, businessId, l, job) };
  }
  // B22 step 9: the voice-note language (a tap, "voice luganda", or the bare word while none is saved).
  if (deps.voice) {
    const answered = await answerVoiceLanguage(deps, msg, l);
    if (answered !== null) return answered;
  }
  // B21 D10: a review tap, or text that answers the open question, is an answer, never a book line.
  if (deps.review && (msg.type === "interactive" || msg.type === "text")) {
    const answered = await answerReview(deps.review, msg, businessId, l);
    if (answered !== null) return { upload: "review", result: answered };
  }
  // B31: a text that is wholly a question is answered here. Nothing is stored and no job is queued.
  const asked = msg.type === "text" && deps.questions ? bodyOf(msg) : null;
  if (asked !== null && deps.questions) {
    const result = await answerQuestion(deps.questions, { waUserId: msg.wa_user_id, inboundId: msg.id, businessId }, asked, l);
    if (result !== null) return { upload: "question", result };
  }
  // Other button taps, reactions, locations…: nothing to book.
  const prep: Prep =
    msg.type === "text" ? prepareText(msg) : MEDIA_TYPES.has(msg.type) ? await prepareMedia(deps, msg) : { ok: false, ignore: true };
  if (!prep.ok) {
    if ("ignore" in prep) {
      l.info("books_upload_ignored", { type: msg.type });
      return { upload: "ignored" };
    }
    await reply(deps, msg, UPLOAD_COPY[prep.refuse], l);
    l.info("books_upload_refused", { type: msg.type, reason: prep.reason });
    return { upload: "refused", reason: prep.reason };
  }
  const f = prep.file;

  const created = await deps.store.create({
    businessId, inboundId: msg.id, waUserId: msg.wa_user_id, kind: f.kind, mime: f.mime,
    bytes: f.bytes.length, sha256: f.sha256, path: sourcePath(businessId, f.ext),
  });
  if (created.duplicate) {
    // Q110: a statement read before B25 set no starting balance. Sent again, the lines it left in the books do.
    const start = f.kind === "momo_statement" && created.duplicate_of !== null
      ? await deps.store.startFromResent(businessId, created.duplicate_of) : null;
    await reply(deps, msg, start?.result === "set" ? startSetText(start.provider, start.date)
      : start?.result === "unusable" ? UPLOAD_COPY.duplicateNoStart : UPLOAD_COPY.duplicate, l);
    l.info("books_upload_duplicate", { source_id: created.source_id, kind: f.kind, start: start?.result ?? "none" });
    return { upload: "duplicate", source_id: created.source_id };
  }

  // The path is read back from the row: a rerun planned a new one that source_create ignored.
  const src = await deps.store.source(created.source_id);
  if (src === null || src.business_id !== businessId) throw new Error("books ingest: source not readable");
  if (src.status === "received") {
    if (src.storage_path === null) throw new Error("books ingest: no storage path");
    await putOnce(deps.files, src.storage_path, f);
    await deps.store.move(businessId, src.id, "received", "stored", null);
  }
  await deps.queue.send("extract", BOOKS_EXTRACT, { source_id: src.id });
  l.info("books_upload_queued", { source_id: src.id, kind: f.kind, bytes: f.bytes.length });
  return { upload: "queued", source_id: src.id };
}
