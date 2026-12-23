// B23 step 9 without a database: the order things happen in for an unknown number, and its failures.
import { describe, expect, it, vi } from "vitest";
import type { UploadDeps } from "../../../../src/system/books/ingest.ts";
import { MemoryMessenger } from "../../../../src/system/whatsapp/messenger.ts";
import { handleIngest, type IngestDeps, signupReplyKey } from "../../../../src/system/whatsapp/onboarding/handler.ts";
import type { InboundRow, OnboardingRow } from "../../../../src/system/whatsapp/onboarding/store.ts";
import { memoryLog } from "../../../helpers.ts";

const ID = "6b1f0f5e-1f7a-4d43-9c55-0a6f3c1b2d11";
const SHOP = "8d3f0f5e-1f7a-4d43-9c55-0a6f3c1b2d33";
const URL = "https://kitabo.test/signup";

function setup(over: { row?: OnboardingRow; status?: InboundRow["status"]; due?: boolean; window?: "outside" } = {}) {
  const order: string[] = [];
  const messenger = new MemoryMessenger();
  const msg: InboundRow = { id: ID, wa_message_id: "wamid.1", wa_user_id: "UG.abc", type: "text", sent_at: null, payload: { text: { body: "private words" } }, status: over.status ?? "received" };
  const store = {
    inboundGet: vi.fn(async () => msg),
    inboundSetStatus: vi.fn(async () => true),
    discard: vi.fn(async () => { order.push("discard"); return true; }),
    get: vi.fn(async () => over.row ?? null),
    signupReplyDue: vi.fn(async () => { order.push("due"); return over.due ?? true; }),
  };
  const outboundBegin = vi.fn(async (_key: string) => {
    order.push("send");
    return over.window ? { action: "outside_window" as const } : { action: "send" as const };
  });
  const deps: IngestDeps = { store, signupUrl: URL, send: { store: { outboundBegin, outboundFinish: async () => true }, messenger } };
  const mem = memoryLog();
  return { deps, store, outboundBegin, messenger, order, mem, run: () => handleIngest(deps, ID, mem.log) };
}

describe("an unknown number", () => {
  it("has its message dropped first, then gets the signup link under this message's key", async () => {
    const t = setup();
    expect(await t.run()).toEqual({ outcome: "unknown", link_sent: true });
    expect(t.order).toEqual(["discard", "due", "send"]);
    expect(t.outboundBegin.mock.calls[0]![0]).toBe(signupReplyKey(ID));
    expect(t.messenger.sent[0]).toMatchObject({ to: "UG.abc", body: expect.stringContaining(URL) });
    expect(t.mem.lines.join("\n")).not.toContain("private words");
  });
  it("gets nothing when the link isn't due, or outside the 24-hour window", async () => {
    const quiet = setup({ due: false });
    expect(await quiet.run()).toEqual({ outcome: "unknown", link_sent: false });
    expect(quiet.order).toEqual(["discard", "due"]);
    const late = setup({ window: "outside" });
    expect(await late.run()).toEqual({ outcome: "unknown", link_sent: false });
    expect(late.messenger.sent).toHaveLength(0);
  });
  it("a failed send is logged and doesn't fail the job; a failed drop does, so it is tried again", async () => {
    const down = setup();
    down.messenger.sendText = async () => { throw new Error("meta down"); };
    expect(await down.run()).toEqual({ outcome: "unknown", link_sent: false });
    expect(down.mem.parsed().some((l) => l.event === "wa_unknown_reply_failed")).toBe(true);
    const db = setup();
    db.store.discard.mockRejectedValueOnce(new Error("db down"));
    await expect(db.run()).rejects.toThrow("db down");
    expect(db.messenger.sent).toHaveLength(0);
  });
  it("a parked message of a number no longer connected is dropped too", async () => {
    const t = setup({ status: "parked", row: { state: "new_number", business_id: null }, due: false });
    expect(await t.run()).toMatchObject({ outcome: "unknown" });
    expect(t.store.discard).toHaveBeenCalledWith(ID);
  });
});

describe("a connected number, books not wired", () => {
  const row: OnboardingRow = { state: "first_upload", business_id: SHOP };
  it("keeps the message parked, and leaves it so on a rerun", async () => {
    const t = setup({ row });
    expect(await t.run()).toEqual({ outcome: "parked" });
    expect(t.store.inboundSetStatus).toHaveBeenCalledWith(ID, "parked");
    expect(await setup({ row, status: "parked" }).run()).toEqual({ outcome: "done_before", status: "parked" });
    expect(t.order).toEqual([]);
  });
  it.each(["processed", "failed"] as const)("a %s message is final, whoever sent it", async (status) => {
    const t = setup({ status });
    t.deps.uploads = {} as UploadDeps;
    expect(await t.run()).toEqual({ outcome: "done_before", status });
    expect(t.order).toEqual([]);
  });
});
