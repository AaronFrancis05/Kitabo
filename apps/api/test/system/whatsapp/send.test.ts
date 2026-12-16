// D8, invariant 8, V82, V83, V85: the Messenger's request shape and sendText's guarantees.
import { describe, expect, it } from "vitest";
import { MemoryMessenger, MessengerError, MetaCloudMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { MAX_REPLY_CHARS, SendRefused, sendText } from "../../../src/system/whatsapp/send.ts";
import type { OutboundAction, WaStore } from "../../../src/system/whatsapp/store.ts";

const TO = "UG.Abc123xyz";

function stubFetch(respond: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond();
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const meta = (f: typeof fetch) =>
  new MetaCloudMessenger({ accessToken: "t".repeat(40), phoneNumberId: "1234567890", graphVersion: "v27.0", fetch: f });

describe("MetaCloudMessenger", () => {
  it("POSTs a text to the BSUID with recipient, not to (V82, V83)", async () => {
    const { fetch, calls } = stubFetch(() => Response.json({ messages: [{ id: "wamid.SENT1" }] }));
    expect(await meta(fetch).sendText(TO, "Got it: 3 sodas, UGX 4,500")).toEqual({ wa_message_id: "wamid.SENT1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v27.0/1234567890/messages");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${"t".repeat(40)}`);
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      recipient: TO,
      type: "text",
      text: { preview_url: false, body: "Got it: 3 sodas, UGX 4,500" },
    });
    expect(body).not.toHaveProperty("to");
  });

  it("refuses a phone number as the recipient", async () => {
    const { fetch, calls } = stubFetch(() => Response.json({}));
    await expect(meta(fetch).sendText("256712345123", "hi")).rejects.toThrow("BSUID");
    expect(calls).toHaveLength(0);
  });

  it("maps a Graph error to MessengerError with Meta's code only", async () => {
    const { fetch } = stubFetch(() => Response.json({ error: { code: 131047, message: "Re-engagement message" } }, { status: 400 }));
    const err = await meta(fetch).sendText(TO, "hi").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MessengerError);
    expect(err).toMatchObject({ status: 400, metaCode: "131047" });
  });

  it("maps a network failure to status 0", async () => {
    const fetch = (async () => {
      throw new TypeError("network");
    }) as unknown as typeof globalThis.fetch;
    await expect(meta(fetch).sendText(TO, "hi")).rejects.toMatchObject({ status: 0 });
  });

  it("refuses a success with no message id", async () => {
    const { fetch } = stubFetch(() => Response.json({ messages: [] }));
    await expect(meta(fetch).sendText(TO, "hi")).rejects.toMatchObject({ metaCode: "no_id" });
  });
});

/** Mirrors private.wa_outbound_begin/finish: window per user, one row per key. */
function fakeStore(openUsers: string[]) {
  const rows = new Map<string, string | null>();
  const store: Pick<WaStore, "outboundBegin" | "outboundFinish"> = {
    async outboundBegin(key, user): Promise<OutboundAction> {
      const wamid = rows.get(key);
      if (wamid) return { action: "already_sent", wa_message_id: wamid };
      if (!openUsers.includes(user)) return { action: "outside_window" };
      if (!rows.has(key)) rows.set(key, null); // a pending row is sent again, as in the SQL
      return { action: "send" };
    },
    async outboundFinish(key, wamid) {
      rows.set(key, wamid);
      return true;
    },
  };
  return { store, rows };
}

describe("sendText", () => {
  it("sends once per idempotency key (invariant 8)", async () => {
    const messenger = new MemoryMessenger();
    const { store } = fakeStore([TO]);
    const first = await sendText({ store, messenger }, TO, "Saved.", "reply:wamid.TEXT1");
    const second = await sendText({ store, messenger }, TO, "Saved.", "reply:wamid.TEXT1");
    expect(first).toEqual({ result: "sent", wa_message_id: "wamid.memory.1" });
    expect(second).toEqual({ result: "already_sent", wa_message_id: "wamid.memory.1" });
    expect(messenger.sent).toHaveLength(1);
  });

  it("sends nothing when the 24-hour window is closed (V85)", async () => {
    const messenger = new MemoryMessenger();
    expect(await sendText({ store: fakeStore([]).store, messenger }, TO, "Saved.", "reply:wamid.TEXT2")).toEqual({ result: "outside_window" });
    expect(messenger.sent).toHaveLength(0);
  });

  it("refuses bodies over 600 characters and empty bodies before touching the store", async () => {
    const messenger = new MemoryMessenger();
    const { store, rows } = fakeStore([TO]);
    await expect(sendText({ store, messenger }, TO, "x".repeat(MAX_REPLY_CHARS + 1), "reply:k1")).rejects.toBeInstanceOf(SendRefused);
    await expect(sendText({ store, messenger }, TO, "   ", "reply:k2")).rejects.toBeInstanceOf(SendRefused);
    expect(rows.size).toBe(0);
    expect(await sendText({ store, messenger }, TO, "x".repeat(MAX_REPLY_CHARS), "reply:k3")).toMatchObject({ result: "sent" });
  });

  it("leaves the row pending when Graph fails, and a retry with the same key sends", async () => {
    const { store, rows } = fakeStore([TO]);
    const failing = { sendText: async () => Promise.reject(new MessengerError(500, null)) };
    await expect(sendText({ store, messenger: failing }, TO, "Saved.", "reply:k4")).rejects.toBeInstanceOf(MessengerError);
    expect(rows.get("reply:k4")).toBeNull();
    const ok = new MemoryMessenger();
    expect(await sendText({ store, messenger: ok }, TO, "Saved.", "reply:k4")).toMatchObject({ result: "sent" });
  });
});
