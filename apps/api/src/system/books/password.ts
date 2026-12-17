// B20 step 9 · The password question (plan D2, flow step 5). books.extract finds a locked PDF and moves
// it to needs_password; askPassword asks once. The contact's next text is the answer: answerPassword
// reads it into memory, drops the inbound row's body at once, counts the try, opens the PDF with it,
// and on success extracts inside this same job on the pages in memory. After 3 wrong tries the source
// fails and the owner is asked for an unlocked copy.
// The password is a local variable of answerPassword and nothing else: it is never logged, passed to a
// queue, stored in a row or sent to a model (invariant 12). Logs carry ids, counts and outcomes only.
// Safe to run twice (invariant 8): replies have fixed keys, moves are compare-and-set, and a retry
// whose body is already dropped can't try again, so it asks for the password again without counting.
import { checkCaps, CapReached } from "@kitabo/ai";
import type { Logger } from "../../log.ts";
import { Defer } from "../jobs/registry.ts";
import { sendText, type SendDeps } from "../whatsapp/send.ts";
import type { InboundRow } from "../whatsapp/onboarding/store.ts";
import { extractUnlocked, type BooksExtractDeps, type JobRef } from "./jobs.ts";
import type { PendingPassword } from "./store.ts";

export const MAX_PASSWORD_TRIES = 3;

/** Owner-facing copy, each under 600 characters (product rule). */
export const PASSWORD_COPY = {
  ask: "This PDF is locked with a password. Please reply with the password and I'll open it. I use it once to read the file and never keep it.",
  replaced: "I've set aside the locked file you sent before this one. Please send that statement again without a password.",
  wrong: "That password didn't open the file. Please check it and send it again.",
  giveUp: "That password didn't open the file 3 times, so I've stopped trying. Please send a copy of the statement without a password.",
  lost: "I didn't catch the password. Please send it again.",
  capped: "I've reached today's reading limit. Please send the password again after midnight and I'll open the file then.",
  failed: "I opened the file but couldn't read it. Please send a copy of the statement without a password.",
} as const;
type CopyKey = keyof typeof PASSWORD_COPY;

export interface PasswordDeps {
  /** The books.extract deps: the same store, files, PDF reader and AI wiring run the inline extraction. */
  books: BooksExtractDeps;
  send: SendDeps<"sendText">;
}

export type PasswordOutcome = "opened" | "wrong" | "gave_up" | "lost" | "capped" | "failed" | "not_pending";

export const passwordAskKey = (sourceId: string) => `pw:${sourceId}:ask`;
export const passwordReplacedKey = (sourceId: string) => `pw:${sourceId}:replaced`;
/** The answer's reply: one per inbound row, as the upload path's `up:` keys. */
const answerKey = (inboundId: string) => `up:${inboundId}:0`;

async function say(deps: PasswordDeps, to: string, key: CopyKey, replyKey: string, log: Logger): Promise<void> {
  const out = await sendText(deps.send, to, PASSWORD_COPY[key], replyKey);
  if (out.result === "outside_window") log.warn("books_password_outside_window", { reply: key });
}

/**
 * needs_password → fail it, along flows §10 (needs_password → stored → extracting → failed). Each move
 * is compare-and-set, so a retry picks up where a crash left it.
 */
async function failLocked(deps: PasswordDeps, businessId: string, sourceId: string, reason: string): Promise<void> {
  const { store } = deps.books;
  await store.move(businessId, sourceId, "needs_password", "stored", null);
  await store.move(businessId, sourceId, "stored", "extracting", null);
  await store.move(businessId, sourceId, "extracting", "failed", reason);
  await store.finish(businessId, sourceId, null, true); // the owner hears it here, not in the summary
}

/** D2: ask for a needs_password source's password. Called by books.extract; idempotent. */
export async function askPassword(deps: PasswordDeps, x: { businessId: string; sourceId: string }, log: Logger): Promise<void> {
  const asked = await deps.books.store.passwordAsk(x.businessId, x.sourceId);
  if (asked.replaced !== null) {
    // One locked file per contact at a time: the older one fails and its owner hears why.
    await failLocked(deps, x.businessId, asked.replaced, "password_replaced");
    await say(deps, asked.waUserId, "replaced", passwordReplacedKey(asked.replaced), log);
  }
  await say(deps, asked.waUserId, "ask", passwordAskKey(x.sourceId), log);
  log.info("books_password_asked", { source_id: x.sourceId, replaced: asked.replaced !== null });
}

const textBody = (msg: InboundRow): string | null => {
  const p = msg.payload as Record<string, unknown> | null;
  const text = p !== null && typeof p === "object" ? (p.text as Record<string, unknown> | undefined) : undefined;
  return typeof text?.body === "string" ? text.body : null;
};

/**
 * The contact's text while a password question is pending for `businessId` (SEC-26: the pending row's
 * business must be the contact's upload business). The caller marks the inbound row afterwards.
 */
export async function answerPassword(
  deps: PasswordDeps, msg: InboundRow, pending: PendingPassword, businessId: string, log: Logger, job: JobRef,
): Promise<PasswordOutcome> {
  const { store, files, readPdf } = deps.books;
  const l = log.child({ inbound_id: msg.id, source_id: pending.source_id });
  // The body is read once into this local and dropped from the row before anything else can fail.
  let password: string | null = textBody(msg);
  await store.dropInboundBody(msg.id);
  const to = msg.wa_user_id;
  if (pending.business_id !== businessId) {
    l.warn("books_password_business_mismatch");
    return "not_pending";
  }

  const src = await store.source(pending.source_id);
  if (src === null || src.business_id !== businessId || src.status !== "needs_password") {
    // The question is stale (the file moved on elsewhere): clear it and let this text go.
    await store.passwordClear(to, pending.source_id);
    l.info("books_password_stale", { status: src?.status ?? "gone" });
    return "not_pending";
  }
  if (password === null || password.trim().length === 0) {
    // A retry of a run that dropped the body: the try was not used, so ask again without counting.
    await say(deps, to, "lost", answerKey(msg.id), l);
    l.info("books_password_lost");
    return "lost";
  }

  // D11 before the try: over the cap the file can't be read today, and the password can't wait.
  const ai = deps.books.ai(l);
  try {
    await checkCaps({ store: ai.usage, caps: ai.caps, businessId, now: new Date(ai.now()), rand: ai.rand(), log: ai.log });
  } catch (err) {
    if (!(err instanceof CapReached)) throw err;
    await say(deps, to, "capped", answerKey(msg.id), l);
    l.info("books_password_capped", { scope: err.scope });
    return "capped";
  }

  const tries = await store.passwordTry(to, pending.source_id);
  if (tries === null) {
    password = null;
    await failLocked(deps, businessId, pending.source_id, "password_tries_used");
    await store.passwordClear(to, pending.source_id);
    await say(deps, to, "giveUp", answerKey(msg.id), l);
    l.info("books_password_gave_up", { tries: MAX_PASSWORD_TRIES });
    return "gave_up";
  }

  if (src.storage_path === null) throw new Error("books password: no storage path");
  const bytes = await files.get(src.storage_path);
  let read = await readPdf(bytes, { password });
  if (read.status === "needs_password" && password.trim() !== password) read = await readPdf(bytes, { password: password.trim() });
  password = null; // not needed past this point

  if (read.status === "needs_password") {
    if (tries >= MAX_PASSWORD_TRIES) {
      await failLocked(deps, businessId, pending.source_id, "password_tries_used");
      await store.passwordClear(to, pending.source_id);
      await say(deps, to, "giveUp", answerKey(msg.id), l);
      l.info("books_password_gave_up", { tries });
      return "gave_up";
    }
    await say(deps, to, "wrong", answerKey(msg.id), l);
    l.info("books_password_wrong", { tries });
    return "wrong";
  }
  if (read.status === "unreadable") {
    await failLocked(deps, businessId, pending.source_id, "pdf_unreadable");
    await store.passwordClear(to, pending.source_id);
    await say(deps, to, "failed", answerKey(msg.id), l);
    l.info("books_password_unreadable", { tries });
    return "failed";
  }

  // Opened: needs_password → stored, the question is over, and the pages are read here, in memory.
  await store.move(businessId, pending.source_id, "needs_password", "stored", null);
  await store.passwordClear(to, pending.source_id);
  l.info("books_password_opened", { tries, pages: read.pages.length });
  let out: void | Defer;
  try {
    out = await extractUnlocked(deps.books, pending.source_id, read.pages, l, job);
  } catch (err) {
    // The pages can't be kept for a retry, so a crash here ends the file (the job's own retry would
    // find a body already dropped). The error goes to the logs by name only.
    l.error("books_password_extract_error", { error: err instanceof Error ? err.name : "unknown" });
    await failStuck(deps, businessId, pending.source_id, "password_extract_error");
    await say(deps, to, "failed", answerKey(msg.id), l);
    return "failed";
  }
  if (out instanceof Defer) {
    // A cap reached mid-run (the check above passed): without the password the file can't wait for
    // midnight, so it fails and the owner is asked for an unlocked copy (plan, risks).
    await failStuck(deps, businessId, pending.source_id, "password_cap_mid_run");
    await say(deps, to, "failed", answerKey(msg.id), l);
    return "failed";
  }
  return "opened";
}

/** A source left in stored/extracting by an interrupted inline run → failed. */
async function failStuck(deps: PasswordDeps, businessId: string, sourceId: string, reason: string): Promise<void> {
  const { store } = deps.books;
  await store.move(businessId, sourceId, "stored", "extracting", null);
  await store.move(businessId, sourceId, "extracting", "failed", reason);
  await store.finish(businessId, sourceId, null, true); // the owner hears it here, not in the summary
}
