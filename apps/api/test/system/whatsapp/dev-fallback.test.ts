// B19 D1 (Q40): the dev-only send-by-phone fallback. One retry, only on 131030, only for a listed
// BSUID; the log carries the mask, never the phone.
import { describe, expect, it } from "vitest";
import { DEV_FALLBACK_CODE, MessengerError, MetaCloudMessenger } from "../../../src/system/whatsapp/messenger.ts";
import { memoryLog } from "../../helpers.ts";

const TO = "UG.Dev1";
const PHONE = "+256712345123";

/** Answers each call with the next response in order; records every request body. */
function scripted(...responses: (() => Response)[]) {
  const bodies: Record<string, unknown>[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const next = responses[bodies.length - 1];
    if (!next) throw new Error("unexpected extra call");
    return next();
  }) as unknown as typeof globalThis.fetch;
  return { fetch, bodies };
}

const refused = (code: number) => () =>
  Response.json({ error: { code, message: "refused", error_data: { details: "details here" } } }, { status: 400 });
const ok = (id: string) => () => Response.json({ messages: [{ id }] });

function messenger(fetch: typeof globalThis.fetch, devRecipients?: ReadonlyMap<string, string>) {
  const mem = memoryLog();
  const m = new MetaCloudMessenger({
    accessToken: "t".repeat(40),
    phoneNumberId: "1234567890",
    graphVersion: "v27.0",
    fetch,
    ...(devRecipients ? { devRecipients } : {}),
    log: mem.log,
  });
  return { m, mem };
}

describe("MetaCloudMessenger dev fallback (B19 D1)", () => {
  it("on 131030 to a listed BSUID, retries once with `to` and no `recipient`", async () => {
    const { fetch, bodies } = scripted(refused(131030), ok("wamid.BYPHONE"));
    const { m, mem } = messenger(fetch, new Map([[TO, PHONE]]));
    expect(await m.sendText(TO, "Welcome to Kitabo")).toEqual({ wa_message_id: "wamid.BYPHONE" });
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ recipient: TO });
    expect(bodies[0]).not.toHaveProperty("to");
    expect(bodies[1]).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: PHONE,
      type: "text",
      text: { preview_url: false, body: "Welcome to Kitabo" },
    });
    const lines = mem.parsed();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ event: "wa_dev_fallback", to_masked: "2567XXXXX123", meta_code: DEV_FALLBACK_CODE, details: "details here", dev_fallback: true });
    expect(mem.lines.join("\n")).not.toContain("256712345123");
  });

  it("retries only once: a second failure propagates", async () => {
    const { fetch, bodies } = scripted(refused(131030), refused(131030));
    const { m } = messenger(fetch, new Map([[TO, PHONE]]));
    await expect(m.sendText(TO, "hi")).rejects.toMatchObject({ metaCode: "131030" });
    expect(bodies).toHaveLength(2);
  });

  it.each([
    ["an unlisted BSUID", new Map([["UG.Other", PHONE]]), 131030],
    ["another error code", new Map([[TO, PHONE]]), 131047],
    ["no fallback configured", undefined, 131030],
  ])("does not retry for %s", async (_name, devRecipients, code) => {
    const { fetch, bodies } = scripted(refused(code));
    const { m, mem } = messenger(fetch, devRecipients);
    const err = await m.sendText(TO, "hi").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MessengerError);
    expect(err).toMatchObject({ metaCode: String(code), details: "details here" });
    expect(bodies).toHaveLength(1);
    expect(mem.lines).toHaveLength(0);
  });

  it("does not retry a network failure", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      throw new TypeError("network");
    }) as unknown as typeof globalThis.fetch;
    const { m } = messenger(fetch, new Map([[TO, PHONE]]));
    await expect(m.sendText(TO, "hi")).rejects.toMatchObject({ status: 0 });
    expect(calls).toBe(1);
  });
});
