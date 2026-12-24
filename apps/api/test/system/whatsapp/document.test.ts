// B25 step 10: a PDF is uploaded, then sent by its media id (V228); bad files are refused before any request.
import { describe, expect, it } from "vitest";
import { CAPTION_MAX, checkDocument, DOCUMENT_MAX_BYTES, MemoryMessenger, MessengerError, MetaCloudMessenger, type DocumentMessage } from "../../../src/system/whatsapp/messenger.ts";
import { sendDocument, SendRefused, type SendDeps } from "../../../src/system/whatsapp/send.ts";

const TO = "UG.doc1";
const PDF = new TextEncoder().encode("%PDF-1.7 page");
const DOC: DocumentMessage = { filename: "Kitabo report 2026-11.pdf", caption: "Your November report.", bytes: PDF };

function meta(...answers: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const m = new MetaCloudMessenger({
    accessToken: "test-token", phoneNumberId: "123", graphVersion: "v23.0",
    fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); return answers.shift()!; }) as unknown as typeof fetch,
  });
  return { m, calls };
}
const accepted = () => Response.json({ messages: [{ id: "wamid.doc" }] });

describe("MetaCloudMessenger.sendDocument", () => {
  it("uploads the file, then sends its id with the caption and name, by BSUID", async () => {
    const { m, calls } = meta(Response.json({ id: "555" }), accepted());
    expect(await m.sendDocument(TO, DOC)).toEqual({ wa_message_id: "wamid.doc" });
    expect(calls.map((c) => c.url)).toEqual(["https://graph.facebook.com/v23.0/123/media", "https://graph.facebook.com/v23.0/123/messages"]);
    const form = calls[0]!.init.body as FormData, file = form.get("file") as File;
    expect([[...form.keys()], form.get("messaging_product"), file.name, file.type]).toEqual([["messaging_product", "file"], "whatsapp", DOC.filename, "application/pdf"]);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PDF);
    // fetch writes the form's own content type, with its boundary; one set by hand would break the upload.
    expect(calls[0]!.init.headers).toEqual({ Authorization: "Bearer test-token" });
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({
      messaging_product: "whatsapp", recipient_type: "individual", recipient: TO, type: "document",
      document: { id: "555", caption: DOC.caption, filename: DOC.filename },
    });
  });
  it("a refused upload, or one without an id, sends no message and keeps Meta's code", async () => {
    const refused = meta(Response.json({ error: { code: 131053, message: "Media upload error" } }, { status: 400 }));
    await expect(refused.m.sendDocument(TO, DOC)).rejects.toMatchObject({ status: 400, metaCode: "131053" });
    const empty = meta(Response.json({}));
    await expect(empty.m.sendDocument(TO, DOC)).rejects.toBeInstanceOf(MessengerError);
    expect([refused.calls.length, empty.calls.length]).toEqual([1, 1]);
  });
  it("refuses, before any request, a phone as the address and every file checkDocument refuses", async () => {
    const bad: [Partial<DocumentMessage>, string][] = [
      [{ filename: "report.exe" }, "document name"], [{ filename: "../report.pdf" }, "document name"], [{ filename: "a\r\nb.pdf" }, "document name"],
      [{ caption: "  " }, "caption length"], [{ caption: "x".repeat(CAPTION_MAX + 1) }, "caption length"],
      [{ bytes: new TextEncoder().encode("<html>") }, "document type"], [{ bytes: new Uint8Array(0) }, "document type"],
      [{ bytes: new Uint8Array(DOCUMENT_MAX_BYTES + 1) }, "document size"],
    ];
    const { m, calls } = meta();
    for (const [patch, why] of bad) {
      expect(checkDocument({ ...DOC, ...patch })).toBe(why);
      await expect(m.sendDocument(TO, { ...DOC, ...patch })).rejects.toThrow(why);
      await expect(new MemoryMessenger().sendDocument(TO, { ...DOC, ...patch })).rejects.toThrow(why);
    }
    await expect(m.sendDocument("256700000000", DOC)).rejects.toThrow("BSUID");
    expect(calls).toEqual([]);
  });
});

describe("sendDocument", () => {
  const deps = (action: "send" | "already_sent" | "outside_window") => {
    const messenger = new MemoryMessenger(), finished: string[] = [];
    const store = { outboundBegin: async () => ({ action, wa_message_id: "wamid.old" }), outboundFinish: async (_k: string, id: string) => { finished.push(id); return true; } };
    return { messenger, finished, deps: { messenger, store } as unknown as SendDeps<"sendDocument"> };
  };
  it("reads the file only when it is really sent", async () => {
    let loads = 0;
    const doc = { filename: DOC.filename, caption: DOC.caption, load: async () => { loads++; return PDF; } };
    const again = deps("already_sent"), closed = deps("outside_window"), first = deps("send");
    expect(await sendDocument(again.deps, TO, doc, "rp:1")).toEqual({ result: "already_sent", wa_message_id: "wamid.old" });
    expect(await sendDocument(closed.deps, TO, doc, "rp:1")).toEqual({ result: "outside_window" });
    expect([loads, again.messenger.sent.length, closed.messenger.sent.length]).toEqual([0, 0, 0]);
    expect(await sendDocument(first.deps, TO, doc, "rp:1")).toMatchObject({ result: "sent" });
    expect([loads, first.finished.length]).toEqual([1, 1]);
  });
  it("holds the caption to our 600 characters", async () => {
    await expect(sendDocument(deps("send").deps, TO, { filename: DOC.filename, caption: "x".repeat(601), load: async () => PDF }, "rp:1")).rejects.toThrow(SendRefused);
  });
});
