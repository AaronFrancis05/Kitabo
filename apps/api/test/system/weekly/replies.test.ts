// B24 step 7 · STOP, START and "Answer now", through routeUpload with fakes (SEC-48, SEC-26, invariant 8).
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories, ugWhatsAppTemplates } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import { routeUpload, type UploadDeps } from "../../../src/system/books/ingest.ts";
import type { ReviewStore } from "../../../src/system/books/review-loop.ts";
import type { ReviewQuestionView } from "../../../src/system/books/review.ts";
import { WEEKLY_COPY, weeklyWord } from "../../../src/system/weekly/replies.ts";
import { MemoryMessenger } from "../../../src/system/whatsapp/messenger.ts";
import type { InboundRow } from "../../../src/system/whatsapp/onboarding/store.ts";
import { validateTemplates } from "../../../src/system/whatsapp/templates.ts";
import { memoryLog } from "../../helpers.ts";

const BIZ = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const IN = "5d8e4f9a-5c3f-4e4d-9a0b-3c4d5e6f7081";
const Q: ReviewQuestionView = {
  question_id: "0b6f2c7e-3a1d-4c2b-9e8f-1a2b3c4d5e6f", step: "guess", guess: { kind: "expense", category_code: "uncategorised" },
  amount_minor: "80000", currency: "UGX", direction: "out", business_date: "2026-12-15", counterparty: "Mukasa Traders",
};
const msg = (type: string, payload: unknown, id = IN) =>
  ({ id, wa_message_id: "w", wa_user_id: "UG.owner", type, sent_at: "2026-12-21T06:00:00Z", payload, status: "received" }) as InboundRow;
const text = (body: string, id?: string) => msg("text", { text: { body } }, id);
const tap = (label: string, id?: string) => msg("button", { button: { payload: label, text: label } }, id);

function setup(o: { owner?: boolean; next?: ReviewQuestionView | null; passwordPending?: boolean } = {}) {
  const calls: unknown[][] = [];
  const messenger = new MemoryMessenger();
  const keys = new Map<string, string | null>();
  const send = {
    messenger,
    store: {
      async outboundBegin(key: string) {
        const id = keys.get(key);
        if (id) return { action: "already_sent" as const, wa_message_id: id };
        keys.set(key, null);
        return { action: "send" as const };
      },
      async outboundFinish(key: string, id: string) { keys.set(key, id); return true; },
    },
  };
  const review = {
    send, pack: validateCategoryPack(ugCategories), queue: { async send() { return 1; } },
    store: {
      async plan(...a: unknown[]) { calls.push(["plan", ...a]); return 0; },
      async open() { return null; },
      async next() { return o.next ?? null; },
    } as unknown as ReviewStore,
  };
  const notReached = (what: string) => async () => { calls.push([what]); throw new Error(`reached ${what}`); };
  const deps = {
    send, review,
    weekly: { send, review, store: { async set(...a: unknown[]) { calls.push(["set", ...a]); return o.owner === false ? "not_owner" as const : "ok" as const; } } },
    password: { books: { store: { passwordGet: notReached("password") } } },
    store: { create: notReached("book line") },
    files: {}, media: {}, queue: {},
  } as unknown as UploadDeps;
  if (!o.passwordPending) delete deps.password;
  const mem = memoryLog();
  return { calls, messenger, keys, run: (m: InboundRow) => routeUpload(deps, m, BIZ, mem.log) };
}

describe("which messages count", () => {
  it.each(["STOP", "stop", " Stop! ", "Stop summary", "START", "start summary."])("%s is read", (s) => expect(weeklyWord(text(s))).not.toBeNull());
  it.each(["stop selling sodas", "bus stop 5000", "please stop", "start stock 20000", "answer now", ""])("%j is not", (s) => expect(weeklyWord(text(s))).toBeNull());
  it("the template's own button is the one that is read", () => {
    const [label] = validateTemplates(ugWhatsAppTemplates).get("weekly_summary_v1")!.buttons;
    expect(weeklyWord(tap(label!))).toBe("answer");
    expect(weeklyWord(tap("STOP"))).toBeNull(); // typing is the only way to stop (D14)
    expect(weeklyWord(msg("button", {}))).toBeNull();
    expect(weeklyWord(msg("image", { text: { body: "stop" } }))).toBeNull();
  });
});

describe("STOP and START", () => {
  it("the owner's words switch it, with one reply; the same message again sends nothing new", async () => {
    const t = setup();
    expect(await t.run(text("STOP"))).toEqual({ upload: "weekly", result: "stopped" });
    await t.run(text("STOP"));
    expect(await t.run(text("start", "5d8e4f9a-5c3f-4e4d-9a0b-3c4d5e6f7082"))).toEqual({ upload: "weekly", result: "started" });
    expect(t.calls.map((c) => c.slice(0, 4))).toEqual([
      ["set", "UG.owner", IN, false], ["set", "UG.owner", IN, false], ["set", "UG.owner", "5d8e4f9a-5c3f-4e4d-9a0b-3c4d5e6f7082", true],
    ]);
    expect(t.messenger.sent.map((s) => s.body)).toEqual([WEEKLY_COPY.stopped, WEEKLY_COPY.started]);
  });
  it("works while a PDF password question is open", async () => {
    const t = setup({ passwordPending: true });
    expect(await t.run(text("STOP"))).toMatchObject({ result: "stopped" });
    expect(t.calls.map((c) => c[0])).toEqual(["set"]);
    await expect(t.run(text("hunter2"))).rejects.toThrow("reached password"); // control: other text is still the password
  });
  it("from a staff number it stays an ordinary message", async () => {
    const t = setup({ owner: false });
    await expect(t.run(text("STOP"))).rejects.toThrow("reached book line");
    expect(t.messenger.sent).toHaveLength(0);
  });
});

describe("Answer now", () => {
  it("plans for the sender's shop and sends the next question", async () => {
    const t = setup({ next: Q });
    expect(await t.run(tap("Answer now"))).toEqual({ upload: "weekly", result: "asked" });
    expect(t.calls).toEqual([["plan", BIZ, "UG.owner"]]);
    expect(t.messenger.sent).toHaveLength(1);
    expect(t.messenger.sent[0]!.buttons?.map((b) => b.title)).toEqual(["Yes", "No, change", "Not mine"]);
  });
  it("points to a question that is already open", async () => {
    const t = setup({ next: Q });
    t.keys.set(`rv:${Q.question_id}:guess`, "wamid.before");
    expect(await t.run(tap("Answer now"))).toEqual({ upload: "weekly", result: "open" });
    expect(t.messenger.sent.map((s) => s.body)).toEqual([WEEKLY_COPY.open]);
  });
  it("says so when there is no question", async () => {
    const t = setup();
    expect(await t.run(tap("Answer now"))).toEqual({ upload: "weekly", result: "none" });
    expect(t.messenger.sent.map((s) => s.body)).toEqual([WEEKLY_COPY.none]);
  });
  it("any other template button is ignored", async () => {
    const t = setup();
    expect(await t.run(tap("Something else"))).toEqual({ upload: "ignored" });
  });
});
