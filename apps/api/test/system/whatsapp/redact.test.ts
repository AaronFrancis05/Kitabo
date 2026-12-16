// D5 / invariant 12: phones never leave redaction raw; names are dropped; BSUID keys every row.
import { describe, expect, it } from "vitest";
import { WaWebhook } from "../../../src/system/whatsapp/payload.ts";
import { isEmpty, toStoreBatch } from "../../../src/system/whatsapp/redact.ts";
import * as fx from "./fixtures.ts";

const PEPPER = "test-pepper-0123456789abcdef0123456789";
const run = (body: unknown) => toStoreBatch(WaWebhook.parse(body), PEPPER);
// The fixture phones, in the national part every form shares.
const PHONES = ["712345123", "772000111", "700000000"];

describe("toStoreBatch", () => {
  it.each([
    ["text", fx.text()],
    ["image", fx.image()],
    ["document", fx.document()],
    ["audio", fx.audio()],
    ["reply", fx.reply()],
    ["shared contact", fx.sharedContact()],
  ])("stores a %s message keyed by BSUID with no raw phone or name", (_n, body) => {
    const { batch, ignored } = run(body);
    expect(ignored).toBe(0);
    expect(batch.messages).toHaveLength(1);
    expect(batch.messages[0]!.wa_user_id).toBe(fx.BSUID);
    expect(batch.messages[0]!.sent_at).toBe("2025-12-16T08:00:00.000Z");
    const out = JSON.stringify(batch);
    for (const p of PHONES) expect(out).not.toContain(p);
    expect(out).not.toContain("Nakato");
    expect(out).not.toContain("nakato");
    expect(out).not.toContain("Mukasa");
  });

  it("keeps bodies, captions and media ids for the worker", () => {
    expect(run(fx.text()).batch.messages[0]!.payload).toMatchObject({ text: { body: "Sold 3 sodas 4500" } });
    expect(run(fx.image()).batch.messages[0]!.payload).toMatchObject({ image: { id: "MEDIA_IMG_1", caption: "receipt" } });
  });

  it("hashes and masks the contact's phone", () => {
    const c = run(fx.text()).batch.contacts;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ wa_user_id: fx.BSUID, phone_masked: "2567XXXXX123" });
    expect(c[0]!.phone_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("stores a username-only message by BSUID with no phone", () => {
    const { batch } = run(fx.usernameOnly());
    expect(batch.messages[0]!.wa_user_id).toBe("UG.NoPhone42");
    expect(batch.contacts).toEqual([{ wa_user_id: "UG.NoPhone42" }]);
    expect(JSON.stringify(batch)).not.toContain("anon_shop");
  });

  it("records a number change", () => {
    const { batch } = run(fx.userChanged());
    expect(batch.user_changes).toEqual([{ previous_user_id: fx.BSUID, wa_user_id: "UG.NewId99" }]);
    expect(batch.messages[0]!.type).toBe("system");
  });

  it("maps statuses with pricing and error codes, and drops the recipient phone", () => {
    expect(run(fx.sentWithPricing()).batch.statuses).toEqual([
      { wa_message_id: "wamid.OUT1", status: "sent", category: "service", pricing_type: "free_customer_service" },
    ]);
    expect(run(fx.failed()).batch.statuses).toEqual([{ wa_message_id: "wamid.OUT1", status: "failed", error_code: "131047" }]);
    expect(run(fx.status("read")).batch.statuses[0]!.status).toBe("read");
    expect(JSON.stringify(run(fx.status("read")).batch)).not.toContain(fx.PHONE);
  });

  it("ignores an unknown status, an unknown field and a message with no BSUID", () => {
    expect(run(fx.status("deleted"))).toMatchObject({ ignored: 1 });
    const unknown = run(fx.unknownField());
    expect(unknown.ignored).toBe(1);
    expect(isEmpty(unknown.batch)).toBe(true);
    const noBsuid = fx.hook({ messages: [{ from: fx.PHONE, id: "wamid.X", timestamp: fx.TS, type: "text" }] });
    expect(run(noBsuid)).toMatchObject({ ignored: 1 });
  });

  it("never carries a business_id from the payload", () => {
    const body = fx.text() as unknown as { entry: { changes: { value: { messages: Record<string, unknown>[] } }[] }[] };
    body.entry[0]!.changes[0]!.value.messages[0]!.business_id = "00000000-0000-0000-0000-000000000001";
    const { batch } = run(body);
    expect(JSON.stringify(batch)).not.toContain("business_id");
  });

  it("refuses a non-WhatsApp object at the schema", () => {
    expect(WaWebhook.safeParse({ object: "page", entry: [] }).success).toBe(false);
  });
});
