// B20 step 11: the production wiring hands the drain real books.extract / wa.summary handlers, turns the
// upload path on only with WA_MEDIA_HOSTS, sends the D11 cap notice once per key, routes a locked PDF to
// the password question, and loads pdfjs lazily.
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { memoryLog } from "../../helpers.ts";
import type { BooksExtractDeps } from "../../../src/system/books/jobs.ts";
import { PASSWORD_COPY, type PasswordDeps } from "../../../src/system/books/password.ts";
import { buildBooksWiring, CAP_DELAYED_COPY, capDelayedKey, lazyReadPdf, makeBooksNotifier } from "../../../src/system/books/wiring.ts";
import type { AiEnv, WhatsAppEnv } from "../../../src/system/env.ts";
import { BOOKS_EXTRACT, defaultRegistry, WA_SUMMARY } from "../../../src/system/jobs/registry.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import type { SendDeps } from "../../../src/system/whatsapp/send.ts";

const BIZ = "0b6d2f5e-3c1a-4e8b-9f2d-6a7c8e9f0a1b";
const SRC = "5f2a1c3d-7e6b-4a9c-8d0e-1f2a3b4c5d6e";
const USER = "UG.wiring.1";

function sendDeps(): SendDeps<"sendText"> & { mem: MemoryMessenger; keys: string[] } {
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
  });

  it("without WA_MEDIA_HOSTS leaves the upload path off; with it, wires uploads and the password answers", () => {
    const off = buildBooksWiring({ db, wa, ai, media: undefined, send: sendDeps(), log: memoryLog().log, now: () => 0 });
    expect(off.uploads).toBeUndefined();
    const on = buildBooksWiring({ db, wa, ai, media: { WA_MEDIA_HOSTS: ["media.example.net"] }, send: sendDeps(), log: memoryLog().log, now: () => 0 });
    expect(on.uploads?.media).toBeDefined();
    expect(on.uploads?.password?.books.readPdf).toBe(lazyReadPdf);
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

describe("lazyReadPdf (Q21)", () => {
  it("loads pdfjs on first use and reads in memory", async () => {
    const r = await lazyReadPdf(new TextEncoder().encode("not a pdf"));
    expect(r).toMatchObject({ status: "unreadable", pages: [] }); // plus pdfjs's error class name (s63)
  });
});
