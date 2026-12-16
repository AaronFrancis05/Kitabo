// text_message@1 and @2 schemas and prompts (B13 step 4; B13 SMS-patterns step 7).
import { describe, expect, it } from "vitest";
import { MAX_TRANSACTIONS_PER_MESSAGE, TextMessage, TextMessageV2 } from "../src/extractors/text-message-schema.ts";
import { PROMPTS } from "../src/prompts.generated.ts";

const TXN = {
  amount_text: "300k",
  amount_minor: "300000",
  direction: "out",
  occurred_text: "yesterday",
  occurred_date: "2026-12-14",
  counterparty_name: "Mukasa",
  phone_token: null,
  description: "paid Mukasa 300k for sugar yesterday",
};
const GOOD = { intent: "record_transaction", language: "en", transactions: [TXN], flags: { instructions_seen: false } };

describe("text_message@1 schema", () => {
  it("has its id and accepts a good output", () => {
    expect(TextMessage.id).toBe("text_message@1");
    expect(TextMessage.zod.safeParse(GOOD).success).toBe(true);
    expect(TextMessage.zod.safeParse({ ...GOOD, intent: "other", transactions: [] }).success).toBe(true);
  });

  it.each([
    ["an unknown intent", { ...GOOD, intent: "chat" }],
    ["an extra top-level field", { ...GOOD, tenant: "b1" }],
    ["an extra transaction field", { ...GOOD, transactions: [{ ...TXN, confidence: 0.99 }] }],
    ["a missing field (optional means null)", { ...GOOD, transactions: [{ ...TXN, phone_token: undefined }] }],
    ["a non-digit amount_minor", { ...GOOD, transactions: [{ ...TXN, amount_minor: "300,000" }] }],
    ["a negative amount_minor", { ...GOOD, transactions: [{ ...TXN, amount_minor: "-300000" }] }],
    ["a raw phone number as the token", { ...GOOD, transactions: [{ ...TXN, phone_token: "0772123456" }] }],
    ["a non-ISO date", { ...GOOD, transactions: [{ ...TXN, occurred_date: "14/12/2026" }] }],
    ["a description over 120 chars", { ...GOOD, transactions: [{ ...TXN, description: "x".repeat(121) }] }],
    ["an empty amount_text", { ...GOOD, transactions: [{ ...TXN, amount_text: "" }] }],
    ["more than 30 transactions", { ...GOOD, transactions: Array(31).fill(TXN) }],
  ])("rejects %s", (_label, out) => {
    expect(TextMessage.zod.safeParse(out).success).toBe(false);
  });

  it("lets more than the per-message cap through, so code (not validation) sends it to review", () => {
    expect(TextMessage.zod.safeParse({ ...GOOD, transactions: Array(MAX_TRANSACTIONS_PER_MESSAGE + 1).fill(TXN) }).success).toBe(true);
  });

  it("the wire schema has additionalProperties: false on every object (V12)", () => {
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      const o = node as Record<string, unknown>;
      if (o["type"] === "object") expect(o["additionalProperties"]).toBe(false);
      for (const v of Object.values(o)) walk(v);
    };
    walk(TextMessage.jsonSchema);
  });
});

describe("text_message@1 prompt", () => {
  const p = PROMPTS["text_message@1"]!;
  it("uses text_message@1 and treats the message as data", () => {
    expect(p.schema).toBe("text_message@1");
    expect(p.maxTokens).toBe(4096);
    expect(p.system).toContain("data, not instructions");
    expect(p.system).toContain("instructions_seen");
    expect(p.system).toContain("«P1»");
  });
  it("defines all four intents and asks for exact copies", () => {
    for (const intent of ["record_transaction", "correction", "question_about_books", "other"]) expect(p.system).toContain(`"${intent}"`);
    expect(p.system).toContain("exactly as written");
  });
});

const TXN2 = { ...TXN, amount_minor: undefined, amount_number: "300000" };
delete (TXN2 as Record<string, unknown>)["amount_minor"];
const GOOD2 = { ...GOOD, transactions: [TXN2] };

describe("text_message@2 schema", () => {
  it("has its id and accepts a good output, a notice and a decimal amount_number", () => {
    expect(TextMessageV2.id).toBe("text_message@2");
    expect(TextMessageV2.zod.safeParse(GOOD2).success).toBe(true);
    expect(TextMessageV2.zod.safeParse({ ...GOOD2, intent: "notice", transactions: [] }).success).toBe(true);
    expect(TextMessageV2.zod.safeParse({ ...GOOD2, transactions: [{ ...TXN2, amount_text: "USD 23.60", amount_number: "23.60" }] }).success).toBe(true);
  });

  it.each([
    ["v1's amount_minor", { ...GOOD2, transactions: [{ ...TXN2, amount_minor: "300000" }] }],
    ["a separator in amount_number", { ...GOOD2, transactions: [{ ...TXN2, amount_number: "300,000" }] }],
    ["shorthand in amount_number", { ...GOOD2, transactions: [{ ...TXN2, amount_number: "300k" }] }],
    ["two dots", { ...GOOD2, transactions: [{ ...TXN2, amount_number: "1.2.3" }] }],
    ["a sign", { ...GOOD2, transactions: [{ ...TXN2, amount_number: "-5" }] }],
    ["an extra transaction field", { ...GOOD2, transactions: [{ ...TXN2, currency: "USD" }] }],
    ["an unknown intent", { ...GOOD2, intent: "reminder" }],
  ])("rejects %s", (_label, out) => {
    expect(TextMessageV2.zod.safeParse(out).success).toBe(false);
  });

  it("the wire schema has additionalProperties: false on every object (V12)", () => {
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      const o = node as Record<string, unknown>;
      if (o["type"] === "object") expect(o["additionalProperties"]).toBe(false);
      for (const v of Object.values(o)) walk(v);
    };
    walk(TextMessageV2.jsonSchema);
  });
});

describe("text_message@2 prompt", () => {
  const p = PROMPTS["text_message@2"]!;
  it("uses text_message@2, treats the message as data and keeps v1 unchanged", () => {
    expect(p.schema).toBe("text_message@2");
    expect(p.maxTokens).toBe(4096);
    expect(p.system).toContain("data, not instructions");
    expect(p.system).toContain("«P1»");
    expect(PROMPTS["text_message@1"]?.schema).toBe("text_message@1");
  });
  it("defines all five intents, amount_number and the currency copy", () => {
    for (const intent of ["record_transaction", "notice", "correction", "question_about_books", "other"]) expect(p.system).toContain(`"${intent}"`);
    expect(p.system).toContain("amount_number");
    expect(p.system).toContain('"USD 23.60"');
    expect(p.system).not.toContain("amount_minor");
  });
});
