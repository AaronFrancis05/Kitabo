// B21 step 7 · review.ts: button ids, typed answers, texts (D1, D8–D10; invariants 10, 12).
import { validateCategoryPack } from "@kitabo/ai";
import { ugCategories } from "@kitabo/country-packs";
import { describe, expect, it } from "vitest";
import {
  amountText, answerReply, buttonId, changeCategory, CHANGE_KINDS, parseButtonId, questionMessage, reviewInput,
  shortDate, STALE_TEXT, stepOf, typedAction, type ReviewQuestionView,
} from "../../../src/system/books/review.ts";
import { checkButtons } from "../../../src/system/whatsapp/messenger.ts";

const pack = validateCategoryPack(ugCategories);
const Q = "0b6f2c7e-3a1d-4c2b-9e8f-1a2b3c4d5e6f";
const tap = (id: unknown) => ({ type: "interactive", payload: { interactive: { type: "button_reply", button_reply: { id, title: "x" } } } });

const view = (over: Partial<ReviewQuestionView> = {}): ReviewQuestionView => ({
  question_id: Q,
  step: "guess",
  guess: { kind: "expense", category_code: "uncategorised" },
  amount_minor: "80000",
  currency: "UGX",
  direction: "out",
  business_date: "2026-03-05",
  counterparty: "Mukasa Traders",
  ...over,
});

describe("button ids (D8)", () => {
  it("round-trips every action", () => {
    for (const a of ["y", "c", "x", "ry", "rn", ...[...CHANGE_KINDS.in, ...CHANGE_KINDS.out].map((k) => `k:${k}`)] as const) {
      expect(parseButtonId(buttonId(Q, a as never))).toEqual({ questionId: Q, action: a });
    }
  });

  it("refuses anything else: foreign prefixes, bad uuids, unknown actions, kinds step 2 never offers", () => {
    for (const id of [
      "ob:agree", `rv:${Q}`, `rv:${Q}:yes`, `rv:${Q}:k:transfer`, `rv:${Q}:k:fee`, `rv:${Q.toUpperCase()}:y`,
      `rv:not-a-uuid:y`, `rv:${Q}:y:extra`, ` rv:${Q}:y`, `rv:${Q}:y\n`, "", `rv:${Q}:k:`,
    ]) expect(parseButtonId(id), id).toBeNull();
  });

  it("a foreign or garbled tap is `other`, never an answer (invariant 10)", () => {
    expect(reviewInput(tap("ob:agree"))).toEqual({ kind: "other" });
    expect(reviewInput(tap(`rv:${Q}:drop table`))).toEqual({ kind: "other" });
    expect(reviewInput(tap(42))).toEqual({ kind: "other" });
    expect(reviewInput({ type: "interactive", payload: null })).toEqual({ kind: "other" });
    expect(reviewInput(tap(`rv:${Q}:c`))).toEqual({ kind: "tap", questionId: Q, action: "c" });
    expect(reviewInput({ type: "image", payload: {} })).toEqual({ kind: "other" });
  });

  it("maps each action to the step it answers", () => {
    expect([stepOf("y"), stepOf("x"), stepOf("c"), stepOf("k:sale"), stepOf("ry"), stepOf("rn")])
      .toEqual(["guess", "guess", "guess", "change", "rule", "rule"]);
  });
});

describe("typed answers (D10)", () => {
  it("accepts the title, its number or a short word, per step", () => {
    expect(typedAction("guess", "out", " Yes! ")).toBe("y");
    expect(typedAction("guess", "out", "No, change")).toBe("c");
    expect(typedAction("guess", "out", "not mine")).toBe("x");
    expect(typedAction("guess", "in", "3")).toBe("x");
    expect(typedAction("change", "in", "Loan")).toBe("k:loan_in");
    expect(typedAction("change", "in", "1")).toBe("k:sale");
    expect(typedAction("change", "out", "1")).toBe("k:stock_purchase");
    expect(typedAction("change", "out", "my own use")).toBe("k:drawing");
    expect(typedAction("rule", "out", "no")).toBe("rn");
  });

  it("anything else is not an answer (it goes on to the upload path)", () => {
    expect(typedAction("guess", "out", "sent 5000 to john")).toBeNull();
    expect(typedAction("change", "in", "stock")).toBeNull(); // a money-out kind for money in
    expect(typedAction("rule", "out", "maybe")).toBeNull();
    expect(reviewInput({ type: "text", payload: { text: { body: "x".repeat(201) } } })).toEqual({ kind: "other" });
  });
});

describe("pack-default category for step 2 (D1)", () => {
  it("is the direction default for its kind, else the one category that takes the kind", () => {
    expect(changeCategory(pack, "sale", "in")).toBe("sales");
    expect(changeCategory(pack, "loan_in", "in")).toBe("loan_received");
    expect(changeCategory(pack, "capital_in", "in")).toBe("owner_capital");
    expect(changeCategory(pack, "stock_purchase", "out")).toBe("stock");
    expect(changeCategory(pack, "expense", "out")).toBe("uncategorised");
    expect(changeCategory(pack, "drawing", "out")).toBe("owner_drawings");
  });
});

describe("texts", () => {
  it("formats money as UGX with separators, from the string it crosses JSON as", () => {
    expect(amountText("80000", "UGX", 0)).toBe("UGX 80,000");
    expect(amountText("123456789012345678", "UGX", 0)).toBe("UGX 123,456,789,012,345,678");
    expect(() => amountText("1.5", "UGX", 0)).toThrow();
    expect(shortDate("2026-03-05")).toBe("5 Mar 2026");
  });

  it("asks the guess with [Yes] [No, change] [Not mine]", () => {
    const m = questionMessage(view(), pack, 0);
    expect(m.body).toBe("5 Mar 2026: you paid UGX 80,000 to Mukasa Traders.\nI think it's an expense. Is that right?");
    expect(m.buttons.map((b) => b.title)).toEqual(["Yes", "No, change", "Not mine"]);
    expect(m.buttons.map((b) => b.id)).toEqual([`rv:${Q}:y`, `rv:${Q}:c`, `rv:${Q}:x`]);
    expect(checkButtons(m.body, m.buttons)).toBeNull();
  });

  it("names a non-default category and leaves out a missing counterparty", () => {
    const m = questionMessage(view({ direction: "in", guess: { kind: "other_income", category_code: "other_income" }, counterparty: null }), pack, 0);
    expect(m.body).toBe("5 Mar 2026: you received UGX 80,000.\nI think it's other income. Is that right?");
    const s = questionMessage(view({ guess: { kind: "expense", category_code: "rent" } }), pack, 0);
    expect(s.body).toContain("I think it's an expense (Rent).");
  });

  it("step 2 offers three kinds by direction", () => {
    const inn = questionMessage(view({ step: "change", direction: "in" }), pack, 0);
    expect(inn.buttons.map((b) => b.title)).toEqual(["Sale", "Loan", "My own money"]);
    const out = questionMessage(view({ step: "change" }), pack, 0);
    expect(out.buttons.map((b) => [b.title, b.id])).toEqual([
      ["Stock", `rv:${Q}:k:stock_purchase`], ["Expense", `rv:${Q}:k:expense`], ["My own use", `rv:${Q}:k:drawing`],
    ]);
    expect(out.body).toMatch(/What was it\?$/);
    expect(checkButtons(out.body, out.buttons)).toBeNull();
  });

  it("asks the rule with [Yes] [No]", () => {
    const m = questionMessage(view({ step: "rule", guess: { kind: "stock_purchase", category_code: "stock" } }), pack, 0);
    expect(m.body).toBe("That's twice you've told me Mukasa Traders is Stock. Should I always put Mukasa Traders under Stock?");
    expect(m.buttons.map((b) => b.id)).toEqual([`rv:${Q}:ry`, `rv:${Q}:rn`]);
  });

  it("a 200-character name is clipped, and a phone in a name never shows (invariant 12)", () => {
    const long = questionMessage(view({ counterparty: "A".repeat(200) }), pack, 0);
    expect(long.body).not.toContain("A".repeat(41));
    expect([...long.body].length).toBeLessThanOrEqual(600);
    const rule = questionMessage(view({ step: "rule", counterparty: "B".repeat(200), guess: { kind: "expense", category_code: "uncategorised" } }), pack, 0);
    expect([...rule.body].length).toBeLessThanOrEqual(600);
    const phone = questionMessage(view({ counterparty: "JOHN 0772123456" }), pack, 0);
    expect(phone.body).not.toMatch(/772123456/);
  });

  it("replies to each result; a foreign tap gets no reply (D9)", () => {
    expect(answerReply({ result: "confirmed", kind: "expense" }, pack)).toBe("Got it: an expense.");
    expect(answerReply({ result: "changed", kind: "sale" }, pack)).toBe("Got it: a sale.");
    expect(answerReply({ result: "rejected" }, pack)).toBe("OK, I've left it out of your books.");
    expect(answerReply({ result: "rule_created", kind: "stock_purchase", category_code: "stock", counterparty: "Mukasa Traders" }, pack))
      .toBe("Done. From now on I'll put Mukasa Traders under Stock.");
    expect(answerReply({ result: "rule_declined" }, pack)).toBe("OK, I'll keep asking.");
    expect(answerReply({ result: "stale" }, pack)).toBe(STALE_TEXT);
    expect(answerReply({ result: "foreign" }, pack)).toBeNull();
    expect(answerReply({ result: "change" }, pack)).toBeNull();
  });
});
