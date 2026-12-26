// B31 · One reply to a question about the books (plan B31 flow 1–4). Code picks the question and does the sums;
// the model never does (invariant 10). The shop and the owner check are the SQL's (SEC-26); `businessId` here only
// gives the time zone that "today" is read in. One key per inbound message, so a replay sends nothing (invariant 8).
// Logs carry the question type, the period's name and the outcome, never the text or a figure (SEC-14).
import type { CategoryPack } from "@kitabo/ai";
import { businessDate, resolvePeriod } from "@kitabo/domain";
import type { Logger } from "../../log.ts";
import { replyWithReport, type ReportOutcome, type ReportReplyDeps } from "../reports/reply.ts";
import { sendText, type SendDeps } from "../whatsapp/send.ts";
import { answerText, QUESTION_COPY } from "./compose.ts";
import { matchQuestion, type Question, type QuestionPack } from "./match.ts";
import type { QuestionStore } from "./store.ts";

export interface QuestionDeps {
  store: QuestionStore;
  /** The shop's time zone (books/store.ts). */
  business(businessId: string): Promise<{ timezone: string }>;
  send: SendDeps<"sendText">;
  now: () => number;
  pack: QuestionPack;
  categories: CategoryPack;
  /** B25: "report November" gets the month's PDF. */
  reports: ReportReplyDeps;
}

/** The message being answered. */
export interface Asker {
  waUserId: string;
  inboundId: string;
  businessId: string;
}

export type AnswerOutcome = "answered" | "nothing_confirmed" | ReportOutcome | keyof typeof QUESTION_COPY;

export const answerKey = (inboundId: string) => `qa:${inboundId}`;

async function reply(deps: QuestionDeps, to: Asker, text: string, log: Logger): Promise<void> {
  const out = await sendText(deps.send, to.waUserId, text, answerKey(to.inboundId));
  if (out.result === "outside_window") log.warn("question_outside_window", { inbound_id: to.inboundId });
}

async function answer(deps: QuestionDeps, to: Asker, question: Question, log: Logger): Promise<AnswerOutcome> {
  if (question.type === "tax") {
    await reply(deps, to, QUESTION_COPY.tax, log);
    return "tax";
  }
  const { timezone } = await deps.business(to.businessId);
  const today = businessDate(new Date(deps.now()), timezone);
  if (question.type === "report") return replyWithReport(deps.reports, to, question.period, today, log);
  const range = resolvePeriod(question.period, today);
  if (range === null) { // "sales in January 2030": nothing to report yet
    await reply(deps, to, QUESTION_COPY.help, log);
    return "help";
  }
  const facts = await deps.store.ownerFacts(to.waUserId, to.inboundId, range);
  if (facts.result === "not_owner") {
    await reply(deps, to, QUESTION_COPY.not_owner, log);
    return "not_owner";
  }
  const categoryName = question.type === "category" ? (deps.categories.seed.find((c) => c.code === question.category)?.name_en ?? null) : null;
  await reply(deps, to, answerText({ question, facts, range, today, categoryName }), log);
  return facts.sums.length === 0 ? "nothing_confirmed" : "answered";
}

/** Answers `text` when the whole of it is a question Kitabo knows. Null: it isn't, and nothing was sent. */
export async function answerQuestion(deps: QuestionDeps, to: Asker, text: string, log: Logger): Promise<AnswerOutcome | null> {
  const question = matchQuestion(text, deps.pack);
  if (question === null) return null;
  const outcome = await answer(deps, to, question, log);
  const period = question.type === "tax" ? null : typeof question.period === "string" ? question.period : "month";
  log.info("question_answered", { inbound_id: to.inboundId, question: question.type, period, result: outcome });
  return outcome;
}

/** What the model called the message, when it isn't a record: these get a fixed reply (D9). "notice" keeps the summary's. */
const LABEL_REPLY = { question_about_books: "help", other: "help", correction: "correction" } as const;

export const isLabelled = (reason: string | null): reason is keyof typeof LABEL_REPLY => reason !== null && Object.hasOwn(LABEL_REPLY, reason);

export async function replyToLabel(deps: QuestionDeps, to: Asker, label: keyof typeof LABEL_REPLY, log: Logger): Promise<void> {
  await reply(deps, to, QUESTION_COPY[LABEL_REPLY[label]], log);
  // The count of missed questions decides whether the phrase list is enough (plan B31, trade-off).
  log.info("question_missed", { inbound_id: to.inboundId, label });
}
