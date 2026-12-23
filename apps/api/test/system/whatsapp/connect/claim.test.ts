// B23 step 8 without a database: what tryConnect leaves alone, its failures, and the bot's words.
import { describe, expect, it, vi } from "vitest";
import { AuthAdminError } from "../../../../src/system/auth/admin.ts";
import { type ClaimResult, type ConnectDeps, connectReplyKey, type DecideResult, tryConnect } from "../../../../src/system/whatsapp/connect/claim.ts";
import { confirmButtons, confirmReply, maskEmail, parseTap, REPLIES, REPLY_MAX, saysConnect } from "../../../../src/system/whatsapp/connect/code.ts";
import { checkButtons, MemoryMessenger } from "../../../../src/system/whatsapp/messenger.ts";
import type { InboundRow, OnboardingRow } from "../../../../src/system/whatsapp/onboarding/store.ts";
import { memoryLog } from "../../../helpers.ts";

const ID = "6b1f0f5e-1f7a-4d43-9c55-0a6f3c1b2d11";
const USER = "7c2f0f5e-1f7a-4d43-9c55-0a6f3c1b2d22";
const SHOP = "8d3f0f5e-1f7a-4d43-9c55-0a6f3c1b2d33";
const CONFIRM: ClaimResult = { result: "confirm", id: ID, user_id: USER, business_id: SHOP };

const msg = (type: string, payload: unknown): InboundRow =>
  ({ id: ID, wa_message_id: "wamid.1", wa_user_id: "UG.abc", type, sent_at: null, payload, status: "received" });
const text = (body: string) => msg("text", { text: { body } });
const tap = (id: unknown) => msg("interactive", { interactive: { button_reply: { id } } });

function setup(over: { claimed?: ClaimResult; shop?: boolean; allowed?: boolean } = {}) {
  const messenger = new MemoryMessenger();
  const keys: string[] = [];
  const deps = {
    store: {
      claim: vi.fn(async (): Promise<ClaimResult> => over.claimed ?? CONFIRM),
      decide: vi.fn(async (): Promise<DecideResult> => "connected"),
      shopName: vi.fn(async () => "Nakato Duka"),
      discard: vi.fn(async () => true),
    },
    auth: { emailOf: vi.fn(async () => "aisha@example.com") },
    onboarding: { get: vi.fn(async () => (over.shop ? ({ state: "first_upload", business_id: SHOP } as OnboardingRow) : null)) },
    send: {
      store: {
        outboundBegin: async (key: string) => { keys.push(key); return { action: "send" as const }; },
        outboundFinish: async () => true,
      },
      messenger,
    },
    rateLimitHit: vi.fn(async () => ({ allowed: over.allowed ?? true, retryAfterS: 0 })),
    rateKeySecret: "k".repeat(32),
  } satisfies ConnectDeps;
  const mem = memoryLog();
  return { deps, keys, sent: messenger.sent, mem, run: (m: InboundRow, last?: boolean) => tryConnect(deps, m, mem.log, last) };
}

describe("tryConnect", () => {
  it.each([
    ["ordinary text", text("sold sugar 5000")],
    ["a review button", tap("rv:123:y")],
    ["another button that starts like ours", tap(`cx:${ID}:maybe`)],
    ["a button with no id", tap(undefined)],
    ["a photo", msg("image", { image: { id: "m1", caption: "Connect 7KQ2-M9XA" } })],
    ["a dropped body", msg("text", { type: "text", dropped: true })],
    ["a message already handled", { ...text("Connect 7KQ2-M9XA"), status: "parked" as const }],
  ])("leaves %s to normal handling", async (_, m) => {
    const { deps, sent, run } = setup();
    expect(await run(m)).toBeNull();
    expect(sent).toHaveLength(0);
    for (const f of [deps.store.claim, deps.store.decide, deps.store.discard]) expect(f).not.toHaveBeenCalled();
  });

  it("a bare code that matches nothing: a book entry from a shop, a failed code from anyone else", async () => {
    const shop = setup({ claimed: { result: "invalid" }, shop: true });
    expect(await shop.run(text("Soap 5000"))).toBeNull();
    expect(shop.deps.store.discard).not.toHaveBeenCalled();
    expect(shop.deps.rateLimitHit).not.toHaveBeenCalled();
    // With the word "Connect" it can only be a code.
    expect(await shop.run(text("Connect 7KQ2-M9XA"))).toMatchObject({ result: "invalid", sent: true });

    const stranger = setup({ claimed: { result: "invalid" } });
    expect(await stranger.run(text("7KQ2-M9XA"))).toMatchObject({ result: "invalid", sent: true });
    expect(stranger.deps.store.discard).toHaveBeenCalledWith(ID);
  });

  it("a refused No from a connected number says it is still connected; any other refused tap is uniform", async () => {
    const cases = [[true, "n", "still_connected"], [true, "y", "invalid"], [false, "n", "invalid"], [false, "y", "invalid"]] as const;
    for (const [shop, answer, result] of cases) {
      const { deps, sent, run } = setup({ shop });
      deps.store.decide.mockResolvedValue("invalid");
      expect(await run(tap(`cx:${ID}:${answer}`))).toEqual({ outcome: "connect", result, sent: true });
      expect(sent.map((s) => s.body)).toEqual([REPLIES[result]]);
    }
  });

  it("past the hourly limit a failed code is dropped with no reply", async () => {
    const { deps, sent, run } = setup({ claimed: { result: "invalid" }, allowed: false });
    expect(await run(text("Connect 7KQ2-M9XA"))).toEqual({ outcome: "connect", result: "quiet", sent: false });
    expect(sent).toHaveLength(0);
    expect(deps.store.discard).toHaveBeenCalledWith(ID);
  });

  it("Auth down: the job retries with the message kept, and the last read says so, drops it and still fails", async () => {
    const { deps, sent, keys, mem, run } = setup();
    deps.auth.emailOf.mockRejectedValue(new AuthAdminError("getUserById", 503, null));
    await expect(run(text("Connect 7KQ2-M9XA"))).rejects.toThrow("auth admin");
    expect(sent).toHaveLength(0);
    expect(deps.store.discard).not.toHaveBeenCalled();

    await expect(run(text("Connect 7KQ2-M9XA"), true)).rejects.toThrow("auth admin");
    expect(sent.map((s) => s.body)).toEqual([REPLIES.trouble]);
    expect(keys).toEqual([connectReplyKey(ID)]);
    expect(deps.store.discard).toHaveBeenCalledTimes(1);
    expect(mem.lines.join("\n")).not.toMatch(/7KQ2|aisha/);
  });

  it("Meta down on the last read: the code is dropped anyway (invariant 12)", async () => {
    const { deps, run } = setup();
    deps.send.messenger.sendButtons = async () => { throw new Error("meta down"); };
    deps.send.messenger.sendText = async () => { throw new Error("meta down"); };
    await expect(run(text("Connect 7KQ2-M9XA"), true)).rejects.toThrow("meta down");
    expect(deps.store.discard).toHaveBeenCalledTimes(1);
  });

  it("database down on the last read: a bare code may be a book entry, so it is not dropped", async () => {
    const { deps, sent, run } = setup({ shop: true });
    deps.store.claim.mockRejectedValue(new Error("db down"));
    await expect(run(text("Soap 5000"), true)).rejects.toThrow("db down");
    expect(deps.store.discard).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
});

describe("the bot's words", () => {
  it("masks an email to its first character and domain", () => {
    expect(maskEmail("aisha@gmail.com")).toBe("a•••@gmail.com");
    expect(maskEmail("a@x.ug")).toBe("a•••@x.ug");
    for (const bad of ["", "aisha", "@gmail.com", "aisha@"]) expect(() => maskEmail(bad)).toThrow("not an email address");
  });

  it("the longest question fits WhatsApp's limits, and hidden characters leave the shop's name", () => {
    const body = confirmReply(maskEmail(`a@${"d".repeat(251)}.ug`), "S".repeat(80));
    expect([...body].length).toBeLessThan(REPLY_MAX);
    expect(checkButtons(body, confirmButtons(ID))).toBeNull();
    for (const r of Object.values(REPLIES)) expect(r.length).toBeLessThan(REPLY_MAX);
    expect(confirmReply("a•••@x.ug", "Du\u202Eka\u200B\n Shop")).toContain("(shop: Du ka Shop)");
  });

  it("reads back only the button ids it issues", () => {
    expect(confirmButtons(ID).map((b) => parseTap(b.id))).toEqual([{ connectId: ID, yes: true }, { connectId: ID, yes: false }]);
    for (const bad of [`cx:${ID}`, `cx:${ID}:Y`, `cx:x:y`, ` cx:${ID}:y`, `cx:${ID}:y\n`, "ob:agree"]) expect(parseTap(bad)).toBeNull();
  });

  it("knows a code said with Connect from a bare one", () => {
    for (const t of ["Connect 7KQ2-M9XA", " kitabo connect code: 7KQ2 M9XA"]) expect(saysConnect(t)).toBe(true);
    for (const t of ["7KQ2-M9XA", "Soap 5000"]) expect(saysConnect(t)).toBe(false);
  });
});
