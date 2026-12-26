// B31 step 6: a typed question in routeUpload is answered on the spot: no source, no job, one reply per message.
import { ugCategories, ugQuestions } from "@kitabo/country-packs";
import { validateCategoryPack } from "@kitabo/ai";
import { parseBusinessDate, type DateRange } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { routeUpload, type UploadDeps } from "../../../src/system/books/ingest.ts";
import type { ReviewDeps } from "../../../src/system/books/review-loop.ts";
import { answerKey, type QuestionDeps } from "../../../src/system/questions/answer.ts";
import { QUESTION_COPY } from "../../../src/system/questions/compose.ts";
import { validateQuestionPack } from "../../../src/system/questions/match.ts";
import type { OwnerFacts } from "../../../src/system/questions/store.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import type { InboundRow } from "../../../src/system/whatsapp/onboarding/store.ts";
import type { SendDeps } from "../../../src/system/whatsapp/send.ts";
import { memoryLog } from "../../helpers.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BIZ = uuid(1);
const USER = "UG.asker1";
const NOW = Date.parse("2026-12-23T21:30:00.000Z"); // 24 Dec, 00:30 in Kampala
const OK: OwnerFacts = { result: "ok", currency: "UGX", sums: [{ kind: "sale", direction: "in", category: "sales", total: "612000" }], waiting: 0, waiting_total: "0", latest: parseBusinessDate("2026-12-22") };

class Stop extends Error {}

function world(facts: OwnerFacts = OK) {
  const mem = new MemoryMessenger();
  const sent = new Map<string, string>();
  const send = {
    messenger: mem,
    store: {
      async outboundBegin(key: string) {
        const id = sent.get(key);
        return id === undefined ? { action: "send" as const } : { action: "already_sent" as const, wa_message_id: id };
      },
      async outboundFinish(key: string, id: string) { sent.set(key, id); return true; },
    },
  } as unknown as SendDeps<"sendText">;
  const reads: { user: string; inbound: string; range: DateRange }[] = [];
  const questions: QuestionDeps = {
    store: { async ownerFacts(user, inbound, range) { reads.push({ user, inbound, range }); return facts; } },
    business: async () => ({ timezone: "Africa/Kampala" }), send, now: () => NOW,
    pack: validateQuestionPack(ugQuestions), categories: validateCategoryPack(ugCategories),
    reports: { sender: async () => { throw new Error("no report in this test"); } } as unknown as QuestionDeps["reports"],
  };
  const stored = () => { throw new Stop("the upload path ran"); };
  const deps = {
    store: { create: stored, source: stored, move: stored }, files: {}, media: { fetch: stored },
    queue: { send: stored }, send, questions,
  } as unknown as UploadDeps;
  const log = memoryLog();
  return { deps, mem, sent, reads, log, run: (m: InboundRow) => routeUpload(deps, m, BIZ, log.log) };
}
const text = (body: string, id = uuid(9)): InboundRow =>
  ({ id, wa_message_id: `wamid.${id}`, wa_user_id: USER, type: "text", sent_at: "2026-12-23T21:30:00Z", status: "received", payload: { text: { body } } });

describe("a typed question (flow 1)", () => {
  it("one reply with the figure and dates in the shop's own day; nothing stored, nothing queued", async () => {
    const w = world();
    expect(await w.run(text("How much did I sell this week?"))).toEqual({ upload: "question", result: "answered" });
    expect(w.mem.sent.map((m) => m.body)).toEqual(["Sales, 21 to 24 Dec: UGX 612,000.\nYour latest record is from 22 Dec."]);
    expect(w.reads).toEqual([{ user: USER, inbound: uuid(9), range: { start: "2026-12-21", end: "2026-12-24" } }]);
    expect([...w.sent.keys()]).toEqual([answerKey(uuid(9))]);
  });
  it("delivered twice: one answer (invariant 8); asked again in a new message: a new answer", async () => {
    const w = world();
    await w.run(text("sales today"));
    await w.run(text("sales today"));
    expect(w.mem.sent).toHaveLength(1);
    await w.run(text("sales today", uuid(10)));
    expect(w.mem.sent).toHaveLength(2);
  });
  it("not the owner: refused without a figure", async () => {
    const w = world({ result: "not_owner" });
    expect(await w.run(text("sales today"))).toEqual({ upload: "question", result: "not_owner" });
    expect(w.mem.sent.map((m) => m.body)).toEqual([QUESTION_COPY.not_owner]);
  });
  it("tax, and a month still to come: a fixed reply, and no books are read", async () => {
    const w = world();
    expect(await w.run(text("how much tax do I owe"))).toEqual({ upload: "question", result: "tax" });
    expect(await w.run(text("sales in January 2030", uuid(10)))).toEqual({ upload: "question", result: "help" });
    expect(w.mem.sent.map((m) => m.body)).toEqual([QUESTION_COPY.tax, QUESTION_COPY.help]);
    expect(w.reads).toEqual([]);
  });
  it("nothing confirmed is its own outcome in the log", async () => {
    const w = world({ ...OK, sums: [], latest: null });
    expect(await w.run(text("sales today"))).toEqual({ upload: "question", result: "nothing_confirmed" });
    expect(w.mem.sent.map((m) => m.body)).toEqual(["I have no confirmed records for 24 Dec."]);
  });
  it("a record goes to the upload path, even with a question in it; so does STOP", async () => {
    for (const body of ["sales today 300k", "sold soap 10k. how much this week?", "paid rent today", "STOP"]) {
      const w = world();
      await expect(w.run(text(body)), body).rejects.toThrow(Stop);
      expect(w.mem.sent).toEqual([]);
    }
  });
  it("without the question settings, a question is read like any other text", async () => {
    const w = world();
    delete w.deps.questions;
    await expect(w.run(text("sales today"))).rejects.toThrow(Stop);
  });
  it("a failed read sends nothing and throws, so the job retries", async () => {
    const w = world();
    w.deps.questions!.store.ownerFacts = async () => { throw new Error("db down"); };
    await expect(w.run(text("sales today"))).rejects.toThrow("db down");
    expect(w.mem.sent).toEqual([]);
  });
  it("logs the type, period and outcome; never the words or a figure (SEC-14)", async () => {
    const w = world();
    await w.run(text("how much did I sell in November?"));
    expect(w.log.parsed().find((l) => l.event === "question_answered")).toMatchObject({ question: "sales", period: "month", result: "answered" });
    expect(w.log.lines.join("\n")).not.toMatch(/612|November|how much/i);
  });
});

describe("what comes before a question", () => {
  it("an open password question takes the text", async () => {
    const w = world();
    w.deps.password = { books: { store: { async passwordGet() { throw new Stop("password first"); } } } } as unknown as NonNullable<UploadDeps["password"]>;
    await expect(w.run(text("sales today"))).rejects.toThrow("password first");
    expect(w.mem.sent).toEqual([]);
  });
  it("an open review question gets its answer; a question about the books is still answered while it is open", async () => {
    const w = world();
    const answered: string[] = [];
    w.deps.review = {
      send: w.deps.send, pack: validateCategoryPack(ugCategories), queue: { async send() { return 1; } },
      store: {
        async open() { return { question_id: uuid(5), step: "ask", direction: "in" }; },
        async answer(_u: string, _q: string, action: string) { answered.push(action); return { result: "confirmed", kind: "sale" }; },
      },
    } as unknown as ReviewDeps;
    expect(await w.run(text("yes"))).toMatchObject({ upload: "review" });
    expect(answered).toEqual(["y"]);
    expect(await w.run(text("sales today", uuid(10)))).toMatchObject({ upload: "question" });
    expect(answered).toEqual(["y"]);
  });
});
