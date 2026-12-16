// B19 step 7 · flows §8, invariant 9 (only listed edges), invariant 10 (button ids only in their
// state), D4 (typed answers, re-ask limit), D7 (no phone), D10/replay (same replies again).
import { describe, expect, it } from "vitest";
import { checkButtons } from "../../../../src/system/whatsapp/messenger.ts";
import { BUTTON, type ButtonId, type Input } from "../../../../src/system/whatsapp/onboarding/input.ts";
import {
  type Decision,
  decide,
  EDGES,
  FULL_REASKS,
  phoneTakenReplies,
  type RowView,
  replayView,
  STATES,
  type State,
  target,
} from "../../../../src/system/whatsapp/onboarding/machine.ts";
import { MAX_REPLY_CHARS } from "../../../../src/system/whatsapp/send.ts";

const CTX = {
  termsUrl: "https://kitabo-api.vercel.app/legal/terms",
  privacyUrl: "https://kitabo-api.vercel.app/legal/privacy",
};
// Longer than any URL we expect to set, to keep a margin under 600 characters.
const LONG_CTX = { termsUrl: `https://${"a".repeat(60)}.example/legal/terms`, privacyUrl: `https://${"b".repeat(60)}.example/legal/privacy` };

const row = (state: State, extra: Partial<RowView> = {}): RowView => ({
  state,
  asks: 0,
  has_phone: true,
  wallets_pending: null,
  ...extra,
});
const tap = (id: ButtonId): Input => ({ kind: "button", id });
const say = (text: string): Input => ({ kind: "text", text });
const IMAGE: Input = { kind: "media", type: "image" };
const LOCATION: Input = { kind: "other", type: "location" };
const ALL_BUTTONS = Object.values(BUTTON);

const edgeKey = (a: State, b: State) => `${a}→${b}`;
const ALLOWED = new Set(EDGES.map(([a, b]) => edgeKey(a, b)));

describe("edge table (flows §8)", () => {
  // [from, input, step kind, to]
  const cases: [State, Input, string, State | null][] = [
    ["new_number", say("hello"), "greet", "consent_pending"],
    ["new_number", IMAGE, "greet", "consent_pending"],
    ["new_number", LOCATION, "greet", "consent_pending"],
    ["consent_pending", tap(BUTTON.agree), "agree", "business_name"],
    ["consent_pending", say("I agree"), "agree", "business_name"],
    ["consent_pending", say(" YES! "), "agree", "business_name"],
    ["consent_pending", say("1"), "agree", "business_name"],
    ["consent_pending", tap(BUTTON.decline), "decline", "declined"],
    ["consent_pending", say("No, thanks."), "decline", "declined"],
    ["consent_pending", say("2"), "decline", "declined"],
    ["consent_pending", say("maybe"), "reask", "consent_pending"],
    ["consent_pending", IMAGE, "reask", "consent_pending"],
    ["business_name", say("Nakato General Store"), "name", "wallets"],
    ["business_name", say("https://spam.example"), "reask", "business_name"],
    ["business_name", IMAGE, "reask", "business_name"],
    ["wallets", tap(BUTTON.mtn), "wallets", "wallets_bank"],
    ["wallets", tap(BUTTON.airtel), "wallets", "wallets_bank"],
    ["wallets", tap(BUTTON.both), "wallets", "wallets_bank"],
    ["wallets", say("airtel"), "wallets", "wallets_bank"],
    ["wallets", say("bank"), "reask", "wallets"],
    ["wallets_bank", tap(BUTTON.bankYes), "bank", "first_upload"],
    ["wallets_bank", tap(BUTTON.bankNo), "bank", "first_upload"],
    ["wallets_bank", say("no"), "bank", "first_upload"],
    ["wallets_bank", say("sometimes"), "reask", "wallets_bank"],
    ["declined", say("hello again"), "none", null],
    ["first_upload", IMAGE, "none", null],
    ["first_upload", say("hi"), "none", null],
    ["active", IMAGE, "none", null],
  ];
  it.each(cases)("%s + %j → %s", (from, input, kind, to) => {
    const d = decide(row(from, { wallets_pending: from === "wallets_bank" ? "both" : null }), input, CTX);
    expect(d.step.kind).toBe(kind);
    expect(target(from, d.step)).toBe(to);
  });

  it("covers every edge B19 owns", () => {
    const seen = new Set(cases.filter(([a, , , b]) => b && a !== b).map(([a, , , b]) => edgeKey(a, b as State)));
    expect([...seen].sort()).toEqual([...ALLOWED].sort());
  });
});

describe("only listed edges (invariant 9)", () => {
  const inputs: Input[] = [
    ...ALL_BUTTONS.map(tap),
    ...["hi", "yes", "no", "1", "2", "3", "mtn", "both", "help", "I agree", "Shop One"].map(say),
    IMAGE,
    LOCATION,
  ];
  for (const state of STATES) {
    for (const has_phone of [true, false]) {
      it(`${state} (phone ${has_phone}): every input stays, re-asks, or takes a listed edge`, () => {
        for (const input of inputs) {
          const d = decide(row(state, { has_phone, wallets_pending: "mtn" }), input, CTX);
          const to = target(state, d.step);
          if (to !== null && to !== state) expect(ALLOWED.has(edgeKey(state, to))).toBe(true);
          if (d.step.kind === "reask") expect(d.step.expected).toBe(state);
        }
      });
    }
  }
});

describe("button ids count only in their own state (invariant 10, D4)", () => {
  const OWN: Partial<Record<State, ButtonId[]>> = {
    consent_pending: [BUTTON.agree, BUTTON.decline],
    wallets: [BUTTON.mtn, BUTTON.airtel, BUTTON.both],
    wallets_bank: [BUTTON.bankYes, BUTTON.bankNo],
  };
  for (const state of ["consent_pending", "business_name", "wallets", "wallets_bank"] as const) {
    it(`${state}: a tap from another question re-asks`, () => {
      for (const id of ALL_BUTTONS) {
        const d = decide(row(state, { wallets_pending: "mtn" }), tap(id), CTX);
        if (OWN[state]?.includes(id)) expect(d.step.kind).not.toBe("reask");
        else expect(d.step).toEqual({ kind: "reask", expected: state });
      }
    });
  }
  it("new_number greets whatever is tapped, and moves only to consent_pending", () => {
    for (const id of ALL_BUTTONS) expect(decide(row("new_number"), tap(id), CTX).step.kind).toBe("greet");
  });
});

describe("D7 username-only sender", () => {
  it("says once that a phone is needed, then stays silent", () => {
    for (const state of ["new_number", "consent_pending"] as const) {
      const first = decide(row(state, { has_phone: false }), tap(BUTTON.agree), CTX);
      expect(first.step).toEqual({ kind: "reask", expected: state });
      expect(first.replies).toHaveLength(1);
      expect(first.replies[0]?.body).toMatch(/phone number/);
      expect(decide(row(state, { has_phone: false, asks: 1 }), say("hi"), CTX).replies).toEqual([]);
    }
  });
});

describe("re-ask limit (D4)", () => {
  it("re-asks the full question twice, then sends the short HELP note", () => {
    for (let asks = 0; asks <= 3; asks++) {
      const d = decide(row("wallets", { asks }), say("??"), CTX);
      expect(d.replies).toHaveLength(1);
      const r = d.replies[0];
      if (asks < FULL_REASKS) expect(r?.kind).toBe("buttons");
      else expect(r).toEqual({ kind: "text", body: expect.stringMatching(/HELP/) });
    }
  });
  it("HELP always re-sends the full question, without the sorry line", () => {
    const d = decide(row("consent_pending", { asks: 3 }), say("help"), CTX);
    expect(d.step).toEqual({ kind: "reask", expected: "consent_pending" });
    expect(d.replies[0]?.kind).toBe("buttons");
    expect(d.replies[0]?.body.startsWith("Hello!")).toBe(true);
  });
  it("business_name says why a name was refused", () => {
    expect(decide(row("business_name"), say("x".repeat(81)), CTX).replies[0]?.body).toMatch(/80 characters/);
    expect(decide(row("business_name"), say("visit www.shop.example"), CTX).replies[0]?.body).toMatch(/link/);
    expect(decide(row("business_name"), say("I agree"), CTX).step.kind).toBe("reask");
  });
});

describe("inbound status", () => {
  it("parks media before setup ends and everything in first_upload/active", () => {
    for (const state of ["new_number", "consent_pending", "business_name", "wallets", "wallets_bank"] as const)
      expect(decide(row(state), IMAGE, CTX).inbound).toBe("parked");
    for (const state of ["first_upload", "active"] as const) expect(decide(row(state), say("hi"), CTX).inbound).toBe("parked");
    expect(decide(row("declined"), IMAGE, CTX).inbound).toBe("processed");
    expect(decide(row("consent_pending"), tap(BUTTON.agree), CTX).inbound).toBe("processed");
  });
});

describe("replies", () => {
  it("name, wallets and bank answers produce the next question", () => {
    const named = decide(row("business_name"), say("  Nakato​  Store\n"), CTX);
    expect(named.step).toEqual({ kind: "name", name: "Nakato Store" });
    expect(named.replies[0]?.body).toContain('"Nakato Store"');
    const ready = decide(row("wallets_bank", { wallets_pending: "both" }), tap(BUTTON.bankYes), CTX);
    expect(ready.replies[0]?.body).toContain("Cash, MTN MoMo, Airtel Money and Bank account");
    const cashMtn = decide(row("wallets_bank", { wallets_pending: "mtn" }), tap(BUTTON.bankNo), CTX);
    expect(cashMtn.replies[0]?.body).toContain("Cash and MTN MoMo.");
  });

  it("every reply fits 600 characters and V90's button limits, even with long URLs", () => {
    const decisions: Decision[] = [];
    const inputs: Input[] = [...ALL_BUTTONS.map(tap), say("??"), say("help"), say("x".repeat(81)), say("Ssebo Shop"), IMAGE];
    for (const ctx of [CTX, LONG_CTX])
      for (const state of STATES)
        for (const asks of [0, 1, 2, 3])
          for (const has_phone of [true, false])
            for (const wallets_pending of ["mtn", "airtel", "both", null] as const)
              for (const input of inputs) decisions.push(decide({ state, asks, has_phone, wallets_pending }, input, ctx));
    const replies = [...decisions.flatMap((d) => d.replies), ...phoneTakenReplies()];
    expect(replies.length).toBeGreaterThan(100);
    for (const r of replies) {
      expect([...r.body].length).toBeLessThanOrEqual(MAX_REPLY_CHARS);
      if (r.kind === "buttons") expect(checkButtons(r.body, r.buttons)).toBeNull();
    }
  });
});

describe("replay (D10, step 6 replay result)", () => {
  // Apply a decision to a row as the definer functions do, then replay from the stored row.
  const applied = (before: RowView, d: Decision) => {
    const to = target(before.state, d.step);
    if (to === null) return null;
    return {
      ...before,
      state: to,
      prev_state: before.state,
      asks: d.step.kind === "reask" ? Math.min(before.asks + 1, 3) : 0,
      wallets_pending: d.step.kind === "wallets" ? d.step.choice : before.wallets_pending,
    };
  };
  const inputs: Input[] = [...ALL_BUTTONS.map(tap), say("??"), say("help"), say("Shop One"), IMAGE];
  it("the same message decided again from replayView gives the same step and replies", () => {
    let checked = 0;
    for (const state of STATES)
      for (const asks of [0, 1, 2, 3])
        for (const has_phone of [true, false])
          for (const input of inputs) {
            const before: RowView = { state, asks, has_phone, wallets_pending: "airtel" };
            const first = decide(before, input, CTX);
            const after = applied(before, first);
            if (!after) continue;
            expect(decide(replayView(after), input, CTX)).toEqual(first);
            checked++;
          }
    expect(checked).toBeGreaterThan(200);
  });
});
