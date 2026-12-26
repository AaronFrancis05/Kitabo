// B25 · "Report November" on WhatsApp: the month's PDF to the shop's owner, or one line saying why not (flows §15).
// The sender check is SQL's and comes first: the shop is the sender's own, and only its owner gets a report (D6,
// SEC-26). One key per inbound message, so a replay sends nothing (invariant 8). Logs hold ids only (SEC-14).
import { resolvePeriod, type BusinessDate, type NamedPeriod } from "@kitabo/domain";
import type { Logger } from "../../log.ts";
import type { Asker } from "../questions/answer.ts";
import { answerText, QUESTION_COPY } from "../questions/compose.ts";
import { sendDocument, sendText, type SendDeps } from "../whatsapp/send.ts";
import { makeReport, type MakeDeps } from "./make.ts";
import type { ReportSender } from "./store.ts";
import { reportCaption, reportFileName } from "./words.ts";

export const REPORT_COPY = {
  one_month: "I make a report for one month at a time. Try: report November.",
} as const;

export interface ReportReplyDeps {
  sender: ReportSender["sender"];
  make: MakeDeps;
  send: SendDeps<"sendText" | "sendDocument">;
}

export type ReportOutcome = "report_sent" | "nothing_confirmed" | "not_owner" | "help";

export const reportKey = (inboundId: string) => `rp:${inboundId}`;

export async function replyWithReport(deps: ReportReplyDeps, to: Asker, period: NamedPeriod, today: BusinessDate, log: Logger): Promise<ReportOutcome> {
  const key = reportKey(to.inboundId);
  const say = async (text: string) => {
    const out = await sendText(deps.send, to.waUserId, text, key);
    if (out.result === "outside_window") log.warn("report_outside_window", { inbound_id: to.inboundId });
  };
  const from = await deps.sender(to.waUserId, to.inboundId);
  if (from.result === "not_owner") {
    await say(QUESTION_COPY.not_owner);
    return "not_owner";
  }
  const range = typeof period === "object" || period === "this_month" || period === "last_month" ? resolvePeriod(period, today) : null;
  if (range === null) { // a day, a week or a month still to come
    await say(REPORT_COPY.one_month);
    return "help";
  }
  const report = await makeReport(deps.make, from.business_id, range, log);
  if (report.result === "no_records") {
    await say(answerText({ question: { type: "profit", period }, facts: { result: "ok", ...report.period }, range, today, categoryName: null }));
    return "nothing_confirmed";
  }
  const out = await sendDocument(deps.send, to.waUserId, {
    filename: reportFileName(report.figures), caption: reportCaption(report.figures, today), load: () => deps.make.files.get(report.path),
  }, key);
  if (out.result === "outside_window") log.warn("report_outside_window", { inbound_id: to.inboundId, report_id: report.id });
  return "report_sent";
}
