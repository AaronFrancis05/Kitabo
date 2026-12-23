// D8, invariant 8, V82, V83, V85: the Messenger's request shape and sendText's guarantees.
import { describe, expect, it } from "vitest";
import {
  BUTTON_TITLE_MAX,
  checkButtons,
  cleanDetails,
  DETAILS_MAX,
  MemoryMessenger,
  MessengerError,
  MetaCloudMessenger,
} from "../../../src/system/whatsapp/messenger.ts";
import { MAX_REPLY_CHARS, SendRefused, sendButtons, sendText } from "../../../src/system/whatsapp/send.ts";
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

  it("keeps Meta's error_data.details, masking digit runs (B19 D2)", async () => {
    const details = "Recipient 256712345123 is not a valid WhatsApp user for BSUID sends";
    const { fetch } = stubFetch(() =>
      Response.json({ error: { code: 131030, message: "Recipient not in allowed list", error_data: { details } } }, { status: 400 }),
    );
    const err = (await meta(fetch).sendText(TO, "hi").catch((e: unknown) => e)) as MessengerError;
    expect(err.details).toBe("Recipient [digits] is not a valid WhatsApp user for BSUID sends");
    expect(err.message).toContain("131030");
    expect(err.message).toContain("[digits]");
    expect(err.message).not.toMatch(/[0-9]{7,}/);
  });

  it("falls back to Meta's message when there are no details", async () => {
    const { fetch } = stubFetch(() => Response.json({ error: { code: 100, message: "Invalid parameter" } }, { status: 400 }));
    await expect(meta(fetch).sendText(TO, "hi")).rejects.toMatchObject({ details: "Invalid parameter" });
  });

  it("has null details when Meta sends no text", async () => {
    const { fetch } = stubFetch(() => Response.json({ error: { code: 1 } }, { status: 500 }));
    await expect(meta(fetch).sendText(TO, "hi")).rejects.toMatchObject({ details: null, message: "messenger: send failed (500, 1)" });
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

describe("cleanDetails (B19 D2)", () => {
  it("masks runs of 7+ digits and keeps shorter ones such as error codes", () => {
    expect(cleanDetails("code 131030 for +256712345123 and 1234567")).toBe("code 131030 for +[digits] and [digits]");
  });

  it("cuts to DETAILS_MAX after masking, so no partial number survives the cut", () => {
    const raw = `${"a".repeat(DETAILS_MAX - 3)}256712345123`;
    const out = cleanDetails(raw)!;
    expect(out).toHaveLength(DETAILS_MAX);
    expect(out).not.toMatch(/[0-9]/);
    expect(cleanDetails("x".repeat(1000))).toHaveLength(DETAILS_MAX);
  });

  it("turns control characters into spaces and trims", () => {
    expect(cleanDetails("\n bad\r\nline\u0000 ")).toBe("bad  line");
  });

  it("returns null for non-strings and empty text", () => {
    for (const v of [undefined, null, 42, {}, "", "   "]) expect(cleanDetails(v)).toBeNull();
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

const YES_NO = [
  { id: "ob:agree", title: "I agree" },
  { id: "ob:decline", title: "No thanks" },
];

describe("checkButtons (V90)", () => {
  it("accepts 1–3 unique buttons with short titles", () => {
    expect(checkButtons("Agree?", YES_NO)).toBeNull();
    expect(checkButtons("Pick", [{ id: "a", title: "é".repeat(BUTTON_TITLE_MAX) }])).toBeNull();
    expect(checkButtons("Pick", [{ id: "a", title: "📱".repeat(BUTTON_TITLE_MAX) }])).toBeNull();
  });
  it.each([
    ["no buttons", "Pick", [], "button count"],
    ["4 buttons", "Pick", [1, 2, 3, 4].map((i) => ({ id: `b${i}`, title: `B${i}` })), "button count"],
    ["a 21-char title", "Pick", [{ id: "a", title: "x".repeat(BUTTON_TITLE_MAX + 1) }], "button title length"],
    ["a blank title", "Pick", [{ id: "a", title: "  " }], "button title length"],
    ["an empty id", "Pick", [{ id: "", title: "A" }], "button id length"],
    ["a 257-char id", "Pick", [{ id: "i".repeat(257), title: "A" }], "button id length"],
    ["repeated ids", "Pick", [{ id: "a", title: "A" }, { id: "a", title: "B" }], "duplicate button id"],
    ["repeated titles", "Pick", [{ id: "a", title: "A" }, { id: "b", title: "A" }], "duplicate button title"],
    ["an empty body", " ", YES_NO, "body length"],
    ["a 1025-char body", "x".repeat(1025), YES_NO, "body length"],
  ])("refuses %s", (_name, body, buttons, reason) => {
    expect(checkButtons(body, buttons)).toBe(reason);
  });
});

describe("MetaCloudMessenger.sendButtons", () => {
  it("POSTs an interactive button message to the BSUID (V90)", async () => {
    const { fetch, calls } = stubFetch(() => Response.json({ messages: [{ id: "wamid.BTN1" }] }));
    const buttons = YES_NO.map((b) => ({ ...b, extra: "dropped" }));
    expect(await meta(fetch).sendButtons(TO, "Do you agree?", buttons)).toEqual({ wa_message_id: "wamid.BTN1" });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      recipient: TO,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: "Do you agree?" },
        action: {
          buttons: [
            { type: "reply", reply: { id: "ob:agree", title: "I agree" } },
            { type: "reply", reply: { id: "ob:decline", title: "No thanks" } },
          ],
        },
      },
    });
  });
  it("refuses bad buttons and a phone recipient before any call", async () => {
    const { fetch, calls } = stubFetch(() => Response.json({}));
    await expect(meta(fetch).sendButtons(TO, "Pick", [])).rejects.toThrow("button count");
    await expect(meta(fetch).sendButtons("256712345123", "Pick", YES_NO)).rejects.toThrow("BSUID");
    expect(calls).toHaveLength(0);
  });
});

describe("sendButtons", () => {
  it("sends once per idempotency key and records the buttons (invariant 8)", async () => {
    const messenger = new MemoryMessenger();
    const { store } = fakeStore([TO]);
    expect(await sendButtons({ store, messenger }, TO, "Do you agree?", YES_NO, "ob:wamid.IN1:0")).toEqual({
      result: "sent",
      wa_message_id: "wamid.memory.1",
    });
    expect(await sendButtons({ store, messenger }, TO, "Do you agree?", YES_NO, "ob:wamid.IN1:0")).toEqual({
      result: "already_sent",
      wa_message_id: "wamid.memory.1",
    });
    expect(messenger.sent).toEqual([{ to: TO, body: "Do you agree?", wa_message_id: "wamid.memory.1", buttons: YES_NO }]);
  });

  it("sends nothing when the 24-hour window is closed (V85)", async () => {
    const messenger = new MemoryMessenger();
    expect(await sendButtons({ store: fakeStore([]).store, messenger }, TO, "Agree?", YES_NO, "ob:k0")).toEqual({ result: "outside_window" });
    expect(messenger.sent).toHaveLength(0);
  });

  it("refuses bad buttons, empty and over-long bodies before touching the store", async () => {
    const messenger = new MemoryMessenger();
    const { store, rows } = fakeStore([TO]);
    const refused = (body: string, buttons: { id: string; title: string }[], key: string) =>
      sendButtons({ store, messenger }, TO, body, buttons, key).catch((e: unknown) => e);
    expect(await refused("Pick", [], "ob:k1")).toMatchObject({ reason: "bad_buttons" });
    expect(await refused("Pick", [{ id: "a", title: "x".repeat(21) }], "ob:k2")).toMatchObject({ reason: "bad_buttons" });
    expect(await refused("x".repeat(MAX_REPLY_CHARS + 1), YES_NO, "ob:k3")).toMatchObject({ reason: "too_long" });
    expect(await refused("  ", YES_NO, "ob:k4")).toMatchObject({ reason: "empty" });
    expect(rows.size).toBe(0);
    expect(messenger.sent).toHaveLength(0);
  });

  it("leaves the row pending when Graph fails, and a retry with the same key sends", async () => {
    const { store, rows } = fakeStore([TO]);
    const failing = { sendButtons: async () => Promise.reject(new MessengerError(500, null)) };
    await expect(sendButtons({ store, messenger: failing }, TO, "Agree?", YES_NO, "ob:k5")).rejects.toBeInstanceOf(MessengerError);
    expect(rows.get("ob:k5")).toBeNull();
    expect(await sendButtons({ store, messenger: new MemoryMessenger() }, TO, "Agree?", YES_NO, "ob:k5")).toMatchObject({ result: "sent" });
  });
});

describe("sendTemplate (B24, V204, V210)", () => {
  const T = { name: "weekly_summary_v1", language: "en", params: [{ name: "week", text: "14 Dec to 20 Dec" }, { name: "in", text: "UGX 1" }] };
  const PAYLOAD = {
    messaging_product: "whatsapp", recipient_type: "individual", type: "template",
    template: {
      name: "weekly_summary_v1", language: { code: "en" },
      components: [{ type: "body", parameters: [
        { type: "text", parameter_name: "week", text: "14 Dec to 20 Dec" }, { type: "text", parameter_name: "in", text: "UGX 1" },
      ] }],
    },
  };

  it("POSTs exactly the documented payload, to the BSUID", async () => {
    const { fetch, calls } = stubFetch(() => Response.json({ messages: [{ id: "wamid.T1" }] }));
    expect(await meta(fetch).sendTemplate(TO, T)).toEqual({ wa_message_id: "wamid.T1" });
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([{ ...PAYLOAD, recipient: TO }]);
  });

  it("on the test number, retries once by phone (131030), as every send does", async () => {
    const bodies: unknown[] = [];
    const fetch = (async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return bodies.length === 1 ? Response.json({ error: { code: 131030, message: "no" } }, { status: 400 }) : Response.json({ messages: [{ id: "wamid.T2" }] });
    }) as unknown as typeof globalThis.fetch;
    const m = new MetaCloudMessenger({ accessToken: "t".repeat(40), phoneNumberId: "1234567890", graphVersion: "v27.0", fetch, devRecipients: new Map([[TO, "+256700000001"]]) });
    expect(await m.sendTemplate(TO, T)).toEqual({ wa_message_id: "wamid.T2" });
    expect(bodies).toEqual([{ ...PAYLOAD, recipient: TO }, { ...PAYLOAD, to: "+256700000001" }]);
  });

  it.each<[string, Partial<typeof T>]>([
    ["a line break", { params: [{ name: "week", text: "a\nSECRET" }] }],
    ["a tab", { params: [{ name: "week", text: "a\tSECRET" }] }],
    ["a line separator", { params: [{ name: "week", text: "a\u2028SECRET" }] }],
    ["an empty value", { params: [{ name: "week", text: " " }] }],
    ["a repeated parameter", { params: [{ name: "week", text: "SECRET" }, { name: "week", text: "b" }] }],
    ["a bad parameter name", { params: [{ name: "Week1", text: "SECRET" }] }],
    ["a bad template name", { name: "Weekly Summary" }],
    ["a bad language", { language: "english" }],
  ])("both messengers refuse %s before any call, without repeating the value", async (_name, patch) => {
    const { fetch, calls } = stubFetch(() => Response.json({}));
    const memory = new MemoryMessenger();
    for (const m of [meta(fetch), memory]) {
      const err = await m.sendTemplate(TO, { ...T, ...patch }).then(() => null, (e: Error) => e);
      expect(err?.message).toMatch(/^messenger: /);
      expect(err?.message).not.toContain("SECRET");
    }
    expect(calls).toHaveLength(0);
    expect(memory.sent).toHaveLength(0);
  });

  it("refuses anything but a BSUID", async () => {
    const { fetch, calls } = stubFetch(() => Response.json({}));
    await expect(meta(fetch).sendTemplate("256700000001", T)).rejects.toThrow("BSUID");
    expect(calls).toHaveLength(0);
  });
});
