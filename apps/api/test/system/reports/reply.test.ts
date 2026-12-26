// B25 step 10: "report november" in routeUpload → one PDF to the owner, by key; staff, an empty month and a week get words.
import { ugCategories, ugQuestions } from "@kitabo/country-packs";
import { validateCategoryPack } from "@kitabo/ai";
import { parseBusinessDate, type DateRange } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { routeUpload, type UploadDeps } from "../../../src/system/books/ingest.ts";
import { MemoryFileStore } from "../../../src/system/files/file-store.ts";
import type { QuestionDeps } from "../../../src/system/questions/answer.ts";
import { QUESTION_COPY } from "../../../src/system/questions/compose.ts";
import { validateQuestionPack } from "../../../src/system/questions/match.ts";
import { reportFigures } from "../../../src/system/reports/figures.ts";
import { REPORT_COPY, reportKey } from "../../../src/system/reports/reply.ts";
import type { ReportFacts, ReportRow } from "../../../src/system/reports/store.ts";
import { reportCaption } from "../../../src/system/reports/words.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import type { InboundRow } from "../../../src/system/whatsapp/onboarding/store.ts";
import { memoryLog } from "../../helpers.ts";
import { FRAMES } from "./fixtures.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BIZ, REPORT, USER] = [uuid(1), uuid(7), "UG.asker1"];
const NOW = Date.parse("2026-12-23T21:30:00.000Z"); // 24 Dec, 00:30 in Kampala
class Stop extends Error {}

function world(o: { facts?: ReportFacts; owner?: boolean; open?: boolean } = {}) {
  const mem = new MemoryMessenger(), files = new MemoryFileStore(), mlog = memoryLog();
  const sent = new Map<string, string>(), asked: DateRange[] = [];
  let row: ReportRow | null = null;
  const send = {
    messenger: mem,
    store: {
      async outboundBegin(key: string) {
        const id = sent.get(key);
        if (id !== undefined) return { action: "already_sent" as const, wa_message_id: id };
        return o.open === false ? { action: "outside_window" as const } : { action: "send" as const };
      },
      async outboundFinish(key: string, id: string) { sent.set(key, id); return true; },
    },
  } as unknown as QuestionDeps["reports"]["send"];
  const questions: QuestionDeps = {
    store: { async ownerFacts() { throw new Error("a report reads its own figures"); } },
    business: async () => ({ timezone: "Africa/Kampala" }), send, now: () => NOW,
    pack: validateQuestionPack(ugQuestions), categories: validateCategoryPack(ugCategories),
    reports: {
      send, sender: async () => (o.owner === false ? { result: "not_owner" } : { result: "ok", business_id: BIZ }),
      make: {
        files, render: async () => new TextEncoder().encode("%PDF-1.7 the page"),
        store: {
          async facts(_b, range) { asked.push(range); return o.facts ?? FRAMES.full_month.facts; },
          async begin(_b, _r, _h, figures) { return (row ??= { id: REPORT, status: "rendering", figures, storage_path: null, created_at: new Date(NOW), generated_at: null }); },
          async ready() { return (row = { ...row!, status: "ready", storage_path: `${BIZ}/${REPORT}.pdf`, generated_at: new Date(NOW) }); },
        },
      },
    },
  };
  const stored = () => { throw new Stop("the upload path ran"); };
  const deps = { store: { create: stored, source: stored, move: stored }, files: {}, media: { fetch: stored }, queue: { send: stored }, send, questions } as unknown as UploadDeps;
  const says = (body: string, id = uuid(9)) => {
    const m: InboundRow = { id, wa_message_id: `wamid.${id}`, wa_user_id: USER, type: "text", sent_at: "2026-12-23T21:30:00Z", status: "received", payload: { text: { body } } };
    return routeUpload(deps, m, BIZ, mlog.log);
  };
  return { mem, sent, asked, files, questions, mlog, says };
}
const LEAD = FRAMES.full_month.words.lead.replace(/\u00a0/g, " "); // the approved frame's figure
const NOV = { start: "2026-11-01", end: "2026-11-30" };

describe("a report asked for on WhatsApp", () => {
  it("sends the month's PDF with the page's own figure, and once for a message delivered twice", async () => {
    const w = world();
    expect(await w.says("Report November")).toEqual({ upload: "question", result: "report_sent" });
    expect(w.asked).toEqual([NOV]);
    await w.says("Report November");
    expect(w.mem.sent).toHaveLength(1);
    expect(w.mem.sent[0]).toMatchObject({ to: USER, body: `Your November report. You earned ${LEAD}.`, document: { filename: "Kitabo report 2026-11.pdf" } });
    expect(new TextDecoder().decode(w.mem.sent[0]!.document!.bytes)).toBe("%PDF-1.7 the page");
    expect([...w.sent.keys()]).toEqual([reportKey(uuid(9))]);
    await w.says("Report November", uuid(10)); // asked again: the same file, sent again
    expect([w.mem.sent.length, w.files.objects.size]).toEqual([2, 1]);
  });
  it("no month means the last finished one; this month stops today (D5)", async () => {
    const w = world();
    await w.says("report");
    await w.says("report this month", uuid(10));
    expect(w.asked).toEqual([NOV, { start: "2026-12-01", end: "2026-12-24" }]);
  });
  it("staff are refused before any figure is read (D6)", async () => {
    const w = world({ owner: false });
    expect(await w.says("report")).toEqual({ upload: "question", result: "not_owner" });
    expect(w.mem.sent.map((m) => m.body)).toEqual([QUESTION_COPY.not_owner]);
    expect(w.asked).toEqual([]);
  });
  it("nothing confirmed: said in words with what is waiting, and no PDF", async () => {
    const f = FRAMES.full_month.facts;
    const w = world({ facts: { ...f, period: { ...f.period, sums: [], waiting: 3, waiting_total: "143000", latest: parseBusinessDate("2026-10-31") } } });
    expect(await w.says("report")).toEqual({ upload: "question", result: "nothing_confirmed" });
    expect(w.mem.sent).toHaveLength(1);
    expect(w.mem.sent[0]!.body).toMatch(/^I have no confirmed records for .*Nov/);
    expect(w.mem.sent[0]!.body).toContain("3 items");
    expect(w.mem.sent[0]!.body).toContain("UGX 143,000");
    expect(w.files.objects.size).toBe(0);
  });
  it("a day, a week or a month still to come: what a report covers", async () => {
    for (const body of ["report today", "report last week", "report January 2030"]) {
      const w = world();
      expect(await w.says(body), body).toEqual({ upload: "question", result: "help" });
      expect(w.mem.sent.map((m) => m.body)).toEqual([REPORT_COPY.one_month]);
      expect(w.asked).toEqual([]);
    }
  });
  it("\"report of sales 300k\" is still read as a record", async () => {
    const w = world();
    await expect(w.says("report of sales 300k")).rejects.toThrow(Stop);
    expect(w.mem.sent).toEqual([]);
  });
  it("a crash after Meta took the file: the retry sends it once more, never again after that (ADR-0018)", async () => {
    const w = world();
    const store = w.questions.reports.send.store as { outboundFinish: (k: string, id: string) => Promise<boolean> };
    const finish = store.outboundFinish;
    store.outboundFinish = async () => { throw new Error("connection lost"); };
    await expect(w.says("report")).rejects.toThrow("connection lost");
    store.outboundFinish = finish;
    await w.says("report");
    await w.says("report");
    expect(w.mem.sent).toHaveLength(2);
  });
  it("outside the 24 hours nothing goes out; no log line holds a figure, the shop or the words (SEC-14)", async () => {
    const w = world({ open: false });
    await w.says("report november");
    expect(w.mem.sent).toEqual([]);
    expect(w.mlog.parsed().map((l) => l.event)).toEqual(expect.arrayContaining(["report_made", "report_outside_window", "question_answered"]));
    expect(w.mlog.lines.join("\n")).not.toMatch(/2,?771,?500|Sample|november/i);
  });
});

describe("reportCaption", () => {
  const caption = (name: keyof typeof FRAMES, today: string) => reportCaption(reportFigures(FRAMES[name].facts, FRAMES[name].range, null), parseBusinessDate(today));
  it("says a loss in words, the days of a running month, and the year when it isn't this one", () => {
    expect(caption("loss", FRAMES.loss.made)).toMatch(/^Your [A-Z][a-z]+ report\. Your costs were more than your sales: UGX [\d,]+\.$/);
    expect(caption("so_far", "2026-12-20")).toMatch(/^Your December report, up to the 20th\. You earned UGX [\d,]+\.$/);
    expect(caption("full_month", "2027-02-01")).toBe(`Your November 2026 report. You earned ${LEAD}.`);
  });
});
