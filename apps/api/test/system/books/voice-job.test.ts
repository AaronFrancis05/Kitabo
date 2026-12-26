// B22 step 8: books.extract on a voice note, over a fake store, a fake Sunbird and a scripted model.
// No network and no database; every sentence is invented. The DB path (language answer, reopen) is step 9.
import {
  SpeechToTextError, unavailableImageExtractor,
  type AiDeps, type LLM, type LLMRequest, type LLMResponse, type SpeechDeps, type SpeechInput, type Transcript, type VoiceLanguage,
} from "@kitabo/ai";
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories, ugQuestions } from "@kitabo/country-packs";
import { parseBusinessDate } from "@kitabo/domain";
import { describe, expect, it } from "vitest";
import { createLogger } from "../../../src/log.ts";
import { EXTRACT_ERROR, makeBooksExtractJob, type BooksExtractDeps, type BooksNotifier } from "../../../src/system/books/jobs.ts";
import type { BookOp } from "../../../src/system/books/plan.ts";
import type { BooksStore, LinkWaitingFor, SourceRow, SourceStatus } from "../../../src/system/books/store.ts";
import type { QuestionDeps } from "../../../src/system/questions/answer.ts";
import { QUESTION_COPY } from "../../../src/system/questions/compose.ts";
import { validateQuestionPack } from "../../../src/system/questions/match.ts";
import type { OwnerFacts } from "../../../src/system/questions/store.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { MAX_READS } from "../../../src/system/jobs/backoff.ts";
import { Defer, WA_SUMMARY } from "../../../src/system/jobs/registry.ts";
import { fakeOk } from "../../../../../packages/ai/src/fake-llm.ts";
import { MemoryUsageStore, memoryLog } from "../../../../../packages/ai/test/helpers.ts";
import { opusNote } from "../files/opus-fixture.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BIZ = uuid(1);
const SRC = uuid(2);
const CASH = uuid(10);
const USER = "UG.voiceowner1";
const NOW = Date.parse("2026-12-22T09:00:00.000Z");

interface World {
  status: SourceStatus;
  error: string | null;
  language: VoiceLanguage | null;
  finished: { waitingFor: LinkWaitingFor | null; summarized: boolean }[];
  written: BookOp[][];
  queued: { queue: string; type: string }[];
  notes: string[];
  gets: number;
  stt: SpeechInput[];
  llm: LLMRequest[];
  speechUsage: MemoryUsageStore;
  /** Step 9 race: the language reads after the first, in order (then `language`). */
  lateReads: (VoiceLanguage | null)[];
  reads: number;
  sets: VoiceLanguage[];
  /** s82: the language pinned on the note's link at its first read. */
  pinned: VoiceLanguage | null;
  /** B23: the number is disconnected while the note is being read (the job's first link read still finds it). */
  cut: boolean;
  links: number;
}

/** One stored voice note of `ms`, linked to USER. */
function world(language: VoiceLanguage | null): World {
  return { status: "stored", error: null, language, finished: [], written: [], queued: [], notes: [], gets: 0, stt: [], llm: [], speechUsage: new MemoryUsageStore(), lateReads: [], reads: 0, sets: [], pinned: null, cut: false, links: 0 };
}

function store(w: World): BooksStore {
  const row = (): SourceRow => ({ id: SRC, business_id: BIZ, kind: "voice_note", mime: "audio/ogg", status: w.status, storage_path: `${BIZ}/n.ogg`, created_at: new Date(NOW).toISOString() });
  const s: Partial<BooksStore> = {
    async source() { return row(); },
    async link() { return w.links++ > 0 && w.cut ? null : { source_id: SRC, business_id: BIZ, inbound_id: uuid(3), wa_user_id: USER, waiting_for: null, finished_at: null, summarized_at: null }; },
    async business() { return { base_currency: "UGX", timezone: "Africa/Kampala", country_pack: "ug" }; },
    async accounts() { return [{ id: CASH, kind: "cash", provider: null, archived: false }]; },
    async categories() { return []; },
    async rules() { return []; },
    async move(_b, _s, from, to, err) {
      if (w.status !== from) return false;
      w.status = to;
      w.error = err;
      return true;
    },
    async finish(_b, _s, waitingFor, summarized) { w.finished.push({ waitingFor, summarized }); return true; },
    async voiceLanguage() {
      const late = w.reads++ > 0 ? w.lateReads.shift() : undefined;
      return late === undefined ? w.language : late;
    },
    async voiceLanguageSet(_u, lang) { w.sets.push(lang); w.language = lang; return w.status === "stored" ? [SRC] : []; },
    async voiceLanguagePin(_s, lang) { w.pinned ??= lang; return w.pinned; },
    async activate() { return true; },
    async loadExisting() { return []; },
    async writeBatch(_b, _s, ops) {
      w.written.push([...ops]);
      w.status = "extracted";
      return { already: false, inserted: ops.length, attached: 0 };
    },
  };
  return s as BooksStore;
}

const said = (transactions: unknown[]) => ({ intent: "record_transaction", language: "lg", flags: { instructions_seen: false }, transactions });
const tx = (amount_text: string, amount_number: string, description: string) => ({
  amount_text, amount_number, direction: "out", occurred_text: null, occurred_date: null, counterparty_name: null, phone_token: null, description,
});

function llm(w: World, answer: unknown): LLM {
  return {
    provider: "groq", capabilities: { pdfInput: false, imageInput: false },
    async complete(req: LLMRequest): Promise<LLMResponse> {
      w.llm.push(req);
      if (req.schema.id.startsWith("categorise")) return fakeOk(req.model, { rows: [], flags: { instructions_seen: false } });
      if (req.schema.id.startsWith("voice_message")) return fakeOk(req.model, answer);
      throw new Error(`unexpected call ${req.schema.id}`);
    },
  };
}

type Hear = Transcript | SpeechToTextError;

function deps(w: World, opts: { hear?: Hear; answer?: unknown; ms?: number; speech?: boolean; capped?: boolean } = {}): BooksExtractDeps {
  const usage = new MemoryUsageStore();
  if (opts.capped) {
    usage.spent = { business: 10n ** 12n, global: 10n ** 12n };
    w.speechUsage.spent = usage.spent;
  }
  const caps = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 20_000_000n };
  const ai = (): AiDeps => ({ llm: llm(w, opts.answer ?? said([])), usage, caps, log: memoryLog(), now: () => NOW, rand: () => 0.5 });
  const speech = (): SpeechDeps => ({
    stt: {
      provider: "sunbird", model: "sunbird-stt",
      async transcribe(input) {
        w.stt.push(input);
        const h = opts.hear ?? { text: "", segments: null };
        if (h instanceof Error) throw h;
        return h;
      },
    },
    usage: w.speechUsage, caps, log: memoryLog(), now: () => NOW, rand: () => 0.5, microUsdPerMinute: 15_000n,
  });
  const notify: BooksNotifier = {
    async capDelayed(x) { w.notes.push(`cap:${x.day}`); },
    async passwordNeeded() { throw new Error("no PDFs here"); },
    async voiceLanguage(x) { w.notes.push(`vl:${x.waUserId}:${x.day}`); },
    async voiceNoAmount(x) { w.notes.push(`vn:${x.sourceId}:${x.booked}:${x.heard.length}`); },
  };
  return {
    store: store(w),
    files: { async get() { w.gets++; return opusNote(opts.ms ?? 9_000); }, async put() {} } as unknown as BooksExtractDeps["files"],
    queue: { async send(queue, type) { w.queued.push({ queue, type }); return 1; } } as BooksExtractDeps["queue"],
    ai, speech: opts.speech === false ? undefined : speech,
    imageExtractor: unavailableImageExtractor,
    readPdf: async () => { throw new Error("no PDFs here"); },
    notify, now: () => NOW, pepper: "b22-test-pepper-0123456789abcdef0123",
  };
}

async function runJob(d: BooksExtractDeps, readCt = 1) {
  const job = makeBooksExtractJob(d);
  return job.handle!({ source_id: SRC }, { log: createLogger({ sink: () => {} }), queue: "extract", msgId: 5, readCt, now: () => NOW });
}

const HEARD: Transcript = { text: "nguze sukaali wa 45,000", segments: [{ start_ms: 400, end_ms: 8_600, text: "nguze sukaali wa 45,000" }] };

describe("books.extract on a voice note (B22 step 8)", () => {
  it("without Sunbird the note waits as before (D7)", async () => {
    const w = world("lug");
    await runJob(deps(w, { speech: false }));
    expect(w.finished).toEqual([{ waitingFor: "voice_model", summarized: false }]);
    expect(w).toMatchObject({ status: "stored", gets: 0, stt: [], llm: [] });
  });

  it("with no saved language it asks once that day and keeps the note, unread (D1)", async () => {
    const w = world(null);
    await runJob(deps(w, { hear: HEARD }));
    expect(w.notes).toEqual([`vl:${USER}:2026-12-22`]);
    expect(w.finished).toEqual([{ waitingFor: "voice_language", summarized: true }]);
    expect(w).toMatchObject({ status: "stored", gets: 0, stt: [], llm: [] });
    expect(w.sets).toEqual([]); // no answer came in: nothing reopened, no read queued
    expect(w.queued.filter((q) => q.type === "books.extract")).toEqual([]);
  });

  it("race (s77): an answer saved while it asked → the closed link is reopened and the note queued again", async () => {
    const w = world(null);
    w.lateReads = ["lug"]; // the owner tapped between the check and the finish
    await runJob(deps(w, { hear: HEARD }));
    expect(w.finished).toEqual([{ waitingFor: "voice_language", summarized: true }]);
    expect(w.sets).toEqual(["lug"]);
    expect(w.queued).toContainEqual({ queue: "extract", type: "books.extract" });
    expect(w).toMatchObject({ status: "stored", gets: 0, stt: [], llm: [] }); // the queued run reads it
  });

  it("transcribes in the saved language, books the payment for review with a time locator, and charges by length", async () => {
    const w = world("lug");
    await runJob(deps(w, { hear: HEARD, answer: said([tx("45,000", "45000", "nguze sukaali wa 45,000")]) }));
    expect(w.stt).toHaveLength(1);
    expect(w.stt[0]).toMatchObject({ language: "lug", mime: "audio/ogg" });
    expect(w.stt[0]!.durationMs).toBeGreaterThanOrEqual(9_000);
    expect(w.stt[0]!.durationMs).toBeLessThan(9_020);
    expect(w.status).toBe("extracted");
    const [ins] = w.written[0]!.filter((o): o is Extract<BookOp, { op: "insert" }> => o.op === "insert");
    expect(ins!.locator).toEqual({ start_ms: 400, end_ms: 8_600 });
    expect(ins!.txn).toMatchObject({ amount_minor: "45000", status: "needs_review", extractor_version: "voice_llm@1.0.0" });
    // One Sunbird usage row: 9 s at 15,000 micro-USD a minute, rounded up once.
    expect(w.speechUsage.rows).toHaveLength(1);
    expect(w.speechUsage.rows[0]).toMatchObject({ purpose: "speech_to_text", outcome: "ok", sourceId: SRC, extractorVersion: "voice_llm@1.0.0" });
    expect(w.speechUsage.rows[0]!.costMicroUsd).toBe((BigInt(w.stt[0]!.durationMs) * 15_000n + 59_999n) / 60_000n);
    expect(w.notes).toEqual([]);
    expect(w.queued).toEqual([{ queue: "notify", type: WA_SUMMARY }]);
  });

  it("an amount with no digits books nothing, says what was heard once, and stays out of the summary (D2)", async () => {
    const w = world("lug");
    const text = "nguze sukaali wa mmmm";
    await runJob(deps(w, { hear: { text, segments: null }, answer: said([tx("mmmm", "5000", text)]) }));
    expect(w.written).toEqual([]);
    expect(w.notes).toEqual([`vn:${SRC}:false:1`]);
    expect(w).toMatchObject({ status: "failed", error: "voice_no_amount" });
    expect(w.finished).toEqual([{ waitingFor: null, summarized: true }]);
  });

  it("one amount heard and one not: the first is booked and the owner is asked for the other", async () => {
    const w = world("lug");
    const text = "paid rent 45,000 and sugar mmmm";
    await runJob(deps(w, { hear: { text, segments: null }, answer: said([tx("45,000", "45000", "paid rent 45,000"), tx("mmmm", "5000", "sugar mmmm")]) }));
    expect(w.status).toBe("extracted");
    expect(w.notes).toEqual([`vn:${SRC}:true:1`]);
  });

  it("B23: a number disconnected while its note is read hears nothing about it; the books are written all the same", async () => {
    const quiet = { ...world("lug"), cut: true };
    const text = "nguze sukaali wa mmmm";
    await runJob(deps(quiet, { hear: { text, segments: null }, answer: said([tx("mmmm", "5000", text)]) }));
    expect(quiet).toMatchObject({ status: "failed", error: "voice_no_amount", notes: [], queued: [] });

    const capped = { ...world("lug"), cut: true };
    expect(await runJob(deps(capped, { hear: HEARD, capped: true }))).toBeInstanceOf(Defer);
    expect(capped.notes).toEqual([]);

    const booked = { ...world("lug"), cut: true };
    await runJob(deps(booked, { hear: HEARD, answer: said([tx("45,000", "45000", "nguze sukaali wa 45,000")]) }));
    expect(booked.status).toBe("extracted");
    expect(booked.written).toHaveLength(1);
    expect(booked.queued).toEqual([]);
  });

  it("nothing heard → failed no_speech, no model call", async () => {
    const w = world("eng");
    await runJob(deps(w, { hear: { text: "  ", segments: null } }));
    expect(w).toMatchObject({ status: "failed", error: "no_speech", llm: [] });
    expect(w.queued).toEqual([{ queue: "notify", type: WA_SUMMARY }]);
  });

  it("a note the model calls a notice is unheard: the owner is asked to type it (s78)", async () => {
    const w = world("eng");
    await runJob(deps(w, { hear: { text: "eh hello", segments: null }, answer: { ...said([]), intent: "notice" } }));
    expect(w).toMatchObject({ status: "failed", error: "voice_not_money" });
  });

  describe("B31 step 7: a spoken question", () => {
    const ASK: Transcript = { text: "How much did I sell this week?", segments: null };
    const ANSWER = "Sales, 21 to 22 Dec: UGX 612,000.\nYour latest record is from 22 Dec.";
    const FACTS: OwnerFacts = { result: "ok", currency: "UGX", sums: [{ kind: "sale", direction: "in", category: "sales", total: "612000" }], waiting: 0, waiting_total: "0", latest: parseBusinessDate("2026-12-22") };

    /** Question deps over an outbound log that outlives a crash, and the order of the job's effects. */
    function asking(w: World) {
      const mem = new MemoryMessenger();
      const sent = new Map<string, string>();
      const order: string[] = [];
      const questions: QuestionDeps = {
        store: { async ownerFacts(user, inbound) { order.push(`facts:${user}:${inbound}`); return FACTS; } },
        business: async () => ({ timezone: "Africa/Kampala" }), now: () => NOW,
        pack: validateQuestionPack(ugQuestions), categories: validateCategoryPack(ugCategories),
        reports: { sender: async () => { throw new Error("no report in this test"); } } as unknown as QuestionDeps["reports"],
        send: {
          messenger: mem,
          store: {
            async outboundBegin(key: string) { const id = sent.get(key); return id === undefined ? { action: "send" } : { action: "already_sent", wa_message_id: id }; },
            async outboundFinish(key: string, id: string) { order.push(`sent:${key}`); sent.set(key, id); return true; },
          },
        } as unknown as QuestionDeps["send"],
      };
      const with_ = (opts: Parameters<typeof deps>[1], crash?: "finish" | "writeBatch"): BooksExtractDeps => {
        const d = { ...deps(w, opts), questions };
        for (const step of ["finish", "writeBatch"] as const) {
          const real = d.store[step].bind(d.store) as (...a: unknown[]) => Promise<never>;
          (d.store as unknown as Record<string, unknown>)[step] = async (...a: unknown[]) => {
            if (crash === step) throw new Error(`crash before ${step}`);
            order.push(step);
            return real(...a);
          };
        }
        return d;
      };
      return { mem, order, with_ };
    }

    it("is answered from the transcript: no model call, one reply, closed as told, no summary, nothing booked (D8)", async () => {
      const w = world("eng");
      const a = asking(w);
      await runJob(a.with_({ hear: ASK }));
      expect(w.llm).toEqual([]);
      expect(a.mem.sent.map((m) => m.body)).toEqual([ANSWER]);
      expect(a.order).toEqual([`facts:${USER}:${uuid(3)}`, `sent:qa:${uuid(3)}`, "finish", "writeBatch"]);
      expect(w.finished).toEqual([{ waitingFor: null, summarized: true }]);
      expect(w.written).toEqual([[]]);
      expect(w).toMatchObject({ status: "extracted", queued: [], notes: [] });
    });

    it.each(["finish", "writeBatch"] as const)("a crash before %s: the rerun sends no second answer and closes the note", async (step) => {
      const w = world("eng");
      const a = asking(w);
      await expect(runJob(a.with_({ hear: ASK }, step))).rejects.toThrow("crash");
      expect(w.status).toBe("extracting");
      await runJob(a.with_({ hear: ASK }), 2);
      expect(a.mem.sent).toHaveLength(1);
      expect(w).toMatchObject({ status: "extracted", queued: [] });
      expect(w.finished.every((f) => f.summarized)).toBe(true);
    });

    it("money and a question in one note: the payment is booked and the summary replies", async () => {
      const w = world("eng");
      const a = asking(w);
      const text = "sold soap 10,000 how much did I sell this week";
      await runJob(a.with_({ hear: { text, segments: null }, answer: said([{ ...tx("10,000", "10000", "sold soap 10,000"), direction: "in" }]) }));
      expect(a.mem.sent).toEqual([]);
      expect(w.written[0]!.filter((o) => o.op === "insert")).toHaveLength(1);
      expect(w.queued).toEqual([{ queue: "notify", type: WA_SUMMARY }]);
    });

    it.each([["question_about_books", "help"], ["other", "help"], ["correction", "correction"]] as const)(
      "the model says %s: the %s reply, once, and no summary (D9)", async (intent, copy) => {
        const w = world("eng");
        const a = asking(w);
        await runJob(a.with_({ hear: { text: "eh what is with the books", segments: null }, answer: { ...said([]), intent } }));
        expect(w.llm).toHaveLength(1);
        expect(a.mem.sent.map((m) => m.body)).toEqual([QUESTION_COPY[copy]]);
        expect(w.finished).toEqual([{ waitingFor: null, summarized: true }]);
        expect(w).toMatchObject({ status: "extracted", error: null, queued: [] });
      });

    it("a number disconnected while its note is read hears nothing (B23)", async () => {
      const w = { ...world("eng"), cut: true };
      const a = asking(w);
      await runJob(a.with_({ hear: ASK, answer: { ...said([]), intent: "question_about_books" } }));
      expect(a.mem.sent).toEqual([]);
      expect(a.order.some((o) => o.startsWith("facts"))).toBe(false);
      expect(w.status).toBe("extracted");
    });
  });

  it("a Sunbird refusal that would repeat fails the note at once, with no model call", async () => {
    const w = world("lug");
    await runJob(deps(w, { hear: new SpeechToTextError({ provider: "sunbird", status: 401, errorClass: "http_401", retryable: false }) }));
    expect(w).toMatchObject({ status: "failed", error: "speech_http_401", llm: [] });
    expect(w.speechUsage.rows[0]).toMatchObject({ outcome: "error", stopReason: "http_401" });
  });

  it("a retryable Sunbird failure backs off, then fails the note on the last read (TB8)", async () => {
    const busy = () => new SpeechToTextError({ provider: "sunbird", status: 503, errorClass: "http_503", retryable: true });
    const w = world("lug");
    await expect(runJob(deps(w, { hear: busy() }))).rejects.toBeInstanceOf(SpeechToTextError);
    expect(w.status).toBe("extracting");
    await expect(runJob(deps(w, { hear: busy() }), MAX_READS)).rejects.toBeInstanceOf(SpeechToTextError);
    expect(w).toMatchObject({ status: "failed", error: EXTRACT_ERROR });
  });

  it("s82: a retry after the owner changes language still sends the first read's language (pinned)", async () => {
    const busy = new SpeechToTextError({ provider: "sunbird", status: 408, errorClass: "timeout", retryable: true });
    const w = world("lug");
    await expect(runJob(deps(w, { hear: busy }))).rejects.toBeInstanceOf(SpeechToTextError);
    expect(w.pinned).toBe("lug");
    w.language = "eng"; // "voice english", typed while the first read was retrying
    await runJob(deps(w, { hear: HEARD, answer: said([tx("45,000", "45000", "nguze sukaali wa 45,000")]) }), 2);
    expect(w.stt.map((x) => x.language)).toEqual(["lug", "lug"]);
    expect(w.status).toBe("extracted");
  });

  it("over the spend cap: no Sunbird call, the job waits until 00:00 Kampala (invariant 15)", async () => {
    const w = world("lug");
    const out = await runJob(deps(w, { hear: HEARD, capped: true }));
    expect(out).toBeInstanceOf(Defer);
    expect(w.stt).toEqual([]);
    expect(w.notes).toEqual(["cap:2026-12-22"]);
  });

  it("a stored note over two minutes is refused before Sunbird (D9)", async () => {
    const w = world("lug");
    await runJob(deps(w, { hear: HEARD, ms: 121_000 }));
    expect(w).toMatchObject({ status: "failed", error: "voice_too_long", stt: [] });
  });
});
