// B20 step 11: the production wiring hands the drain real books.extract / wa.summary handlers, turns the
// upload path on only with WA_MEDIA_HOSTS, sends the D11 cap notice once per key, routes a locked PDF to
// the password question, and loads pdfjs lazily.
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { memoryLog } from "../../helpers.ts";
import type { BooksExtractDeps } from "../../../src/system/books/jobs.ts";
import { PASSWORD_COPY, type PasswordDeps } from "../../../src/system/books/password.ts";
import { VOICE_LANGUAGE_ASK, voiceLanguageKey, voiceNoAmountKey, voiceNoAmountText } from "../../../src/system/books/voice.ts";
import { buildBooksWiring, CAP_DELAYED_COPY, capDelayedKey, lazyReadPdf, makeBooksNotifier } from "../../../src/system/books/wiring.ts";
import type { AiEnv, WhatsAppEnv } from "../../../src/system/env.ts";
import { LIMITS } from "../../../src/system/files/sniff.ts";
import { BOOKS_EXTRACT, defaultRegistry, PARKABLE, WA_REVIEW, WA_SUMMARY } from "../../../src/system/jobs/registry.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import type { SendDeps } from "../../../src/system/whatsapp/send.ts";

const BIZ = "0b6d2f5e-3c1a-4e8b-9f2d-6a7c8e9f0a1b";
const SRC = "5f2a1c3d-7e6b-4a9c-8d0e-1f2a3b4c5d6e";
const USER = "UG.wiring.1";

function sendDeps(): SendDeps<"sendText" | "sendButtons" | "sendDocument"> & { mem: MemoryMessenger; keys: string[] } {
  const rows = new Map<string, string | null>();
  const keys: string[] = [];
  const mem = new MemoryMessenger("wamid.wiring");
  return {
    mem, keys, messenger: mem,
    store: {
      async outboundBegin(key: string) {
        keys.push(key);
        const id = rows.get(key);
        if (id) return { action: "already_sent" as const, wa_message_id: id };
        rows.set(key, null);
        return { action: "send" as const };
      },
      async outboundFinish(key: string, id: string) { rows.set(key, id); return true; },
    },
  };
}

// No request is made: the client and env are only read when a job runs.
const db = createClient("http://127.0.0.1:9", "unused");
const wa = { WHATSAPP_ACCESS_TOKEN: "unused", WHATSAPP_GRAPH_VERSION: "v23.0" } as WhatsAppEnv;
const ai = {} as AiEnv;

describe("buildBooksWiring (B20 step 11)", () => {
  it("gives books.extract and wa.summary their handlers, on their queues", () => {
    const w = buildBooksWiring({ db, wa, ai, media: undefined, send: sendDeps(), log: memoryLog().log, now: () => 0 });
    const r = defaultRegistry({ extract: w.extract, summary: w.summary });
    expect(r.get(BOOKS_EXTRACT)).toMatchObject({ queue: "extract" });
    expect(r.get(BOOKS_EXTRACT)?.handle).toBeTypeOf("function");
    expect(r.get(WA_SUMMARY)).toMatchObject({ queue: "notify" });
    expect(r.get(WA_SUMMARY)?.handle).toBeTypeOf("function");
    expect(() => defaultRegistry({ summary: w.extract })).toThrow("wa.summary");
    const rr = defaultRegistry({ review: w.review });
    expect(rr.get(WA_REVIEW)).toMatchObject({ queue: "notify" });
    expect(rr.get(WA_REVIEW)?.handle).toBeTypeOf("function");
    expect(defaultRegistry().get(WA_REVIEW)?.handle).toBeUndefined();
    expect(PARKABLE.has(WA_REVIEW)).toBe(true);
    expect(() => defaultRegistry({ review: w.summary })).toThrow("wa.review");
  });

  it("without WA_MEDIA_HOSTS leaves the upload path off; with it, wires uploads and the password answers", () => {
    const off = buildBooksWiring({ db, wa, ai, media: undefined, send: sendDeps(), log: memoryLog().log, now: () => 0 });
    expect(off.uploads).toBeUndefined();
    const on = buildBooksWiring({ db, wa, ai, media: { WA_MEDIA_HOSTS: ["media.example.net"] }, send: sendDeps(), log: memoryLog().log, now: () => 0 });
    expect(on.uploads?.media).toBeDefined();
    expect(on.uploads?.password?.books.readPdf).toBe(lazyReadPdf);
    expect(on.uploads?.review?.pack.defaults.in.category_code).toBe("sales");
    expect(on.uploads?.questions?.pack.length).toBe(1); // B31: English only, until a Luganda set is checked (Q102)
    expect(on.uploads?.password?.books.questions).toBe(on.uploads?.questions);
  });
});

describe("makeBooksNotifier (D11, D2)", () => {
  it("sends the cap notice keyed per business per day, once", async () => {
    const send = sendDeps();
    const n = makeBooksNotifier(send, () => { throw new Error("unused"); }, memoryLog().log);
    await n.capDelayed({ businessId: BIZ, waUserId: USER, day: "2026-12-17" });
    await n.capDelayed({ businessId: BIZ, waUserId: USER, day: "2026-12-17" });
    expect(send.keys).toEqual([capDelayedKey(BIZ, "2026-12-17"), capDelayedKey(BIZ, "2026-12-17")]);
    expect(send.mem.sent.map((m) => [m.to, m.body])).toEqual([[USER, CAP_DELAYED_COPY]]);
    expect(capDelayedKey(BIZ, "2026-12-17")).toBe(`cap:${BIZ}:2026-12-17`);
  });

  it("asks for the password through askPassword", async () => {
    const send = sendDeps();
    const asked: string[] = [];
    const password = {
      send,
      books: { store: { async passwordAsk(_b: string, s: string) { asked.push(s); return { waUserId: USER, replaced: null }; } } } as unknown as BooksExtractDeps,
    } satisfies PasswordDeps;
    const n = makeBooksNotifier(send, () => password, memoryLog().log);
    await n.passwordNeeded({ businessId: BIZ, sourceId: SRC, waUserId: USER });
    expect(asked).toEqual([SRC]);
    expect(send.mem.sent.map((m) => m.body)).toEqual([PASSWORD_COPY.ask]);
  });
});

describe("makeBooksNotifier: voice notes (B22 D1, D2)", () => {
  const VOICE_USER = "UG.wiringvoice1"; // buttons need a valid BSUID
  it("asks for the language with buttons once per contact per day, by its fixed key (invariant 8)", async () => {
    const send = sendDeps();
    const n = makeBooksNotifier(send, () => { throw new Error("unused"); }, memoryLog().log);
    await n.voiceLanguage({ businessId: BIZ, waUserId: VOICE_USER, day: "2026-12-22" });
    await n.voiceLanguage({ businessId: BIZ, waUserId: VOICE_USER, day: "2026-12-22" });
    expect(send.keys).toEqual([voiceLanguageKey(VOICE_USER, "2026-12-22"), voiceLanguageKey(VOICE_USER, "2026-12-22")]);
    expect(send.mem.sent).toHaveLength(1);
    expect(send.mem.sent[0]).toMatchObject({ to: VOICE_USER, body: VOICE_LANGUAGE_ASK });
    expect(send.mem.sent[0]!.buttons!.map((b) => b.id)).toEqual(["vl:lug", "vl:eng"]);
    expect(voiceLanguageKey(VOICE_USER, "2026-12-22")).toBe(`vl:${VOICE_USER}:2026-12-22`);
  });

  it("sends what was heard once per note", async () => {
    const send = sendDeps();
    const n = makeBooksNotifier(send, () => { throw new Error("unused"); }, memoryLog().log);
    const x = { businessId: BIZ, sourceId: SRC, waUserId: VOICE_USER, heard: ["nguze sukaali"], booked: false };
    await n.voiceNoAmount(x);
    await n.voiceNoAmount(x);
    expect(send.keys).toEqual([voiceNoAmountKey(SRC), voiceNoAmountKey(SRC)]);
    expect(send.mem.sent.map((m) => m.body)).toEqual([voiceNoAmountText(["nguze sukaali"], false)]);
    expect(voiceNoAmountKey(SRC)).toBe(`vn:${SRC}`);
  });
});

describe("lazyReadPdf (Q21)", () => {
  it("loads pdfjs on first use and reads in memory", async () => {
    const r = await lazyReadPdf(new TextEncoder().encode("not a pdf"));
    expect(r).toMatchObject({ status: "unreadable", pages: [] }); // plus pdfjs's error class name (s63)
  });

  it("enforces LIMITS.pdfPages on every read (SEC-32): over the cap → unreadable TooManyPages; at the cap → ok", async () => {
    expect(await lazyReadPdf(pagesPdf(LIMITS.pdfPages + 1))).toEqual({ status: "unreadable", pages: [], error: "TooManyPages" });
    expect(await lazyReadPdf(pagesPdf(LIMITS.pdfPages + 1), { password: "unused" })).toMatchObject({ error: "TooManyPages" }); // the password path too
    const atCap = await lazyReadPdf(pagesPdf(LIMITS.pdfPages));
    expect(atCap.status).toBe("ok");
    expect(atCap.pages).toHaveLength(LIMITS.pdfPages);
  });
});

/** An n-page PDF; every page shares one text stream (same builder as packages/ai/test/pages-pdf.ts). */
function pagesPdf(n: number): Uint8Array {
  const stream = "BT /F1 10 Tf 100 700 Td (Detailed Statement of the sample account) Tj ET";
  const kids = Array.from({ length: n }, (_, i) => `${5 + i} 0 R`).join(" ");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    ...Array.from({ length: n }, () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>"),
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
