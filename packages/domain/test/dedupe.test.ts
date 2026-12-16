import { describe, expect, it } from "vitest";
import {
  exactMatch, fingerprintInput, nameSimilarity, planBatch, receiptMatch, refKey, transferMatch,
  type DedupeRow, type OwnAccount,
} from "../src/dedupe.ts";

// Invented rows shaped like the V76 samples (no real names, amounts or IDs).
const MTN = "acc-mtn";
const AIRTEL = "acc-airtel";
const CARD = "acc-card";
const CASH = "acc-cash";
const OWN: OwnAccount[] = [
  { id: MTN, kind: "mobile_money", provider: "mtn_momo" },
  { id: AIRTEL, kind: "mobile_money", provider: "airtel_money" },
  { id: CASH, kind: "cash", provider: null },
];

function r(over: Partial<DedupeRow> & { id: string }): DedupeRow {
  return {
    account_id: MTN, external_ref: null, direction: "out", ref_leg: "main", amount_minor: 50_000n, currency: "UGX",
    occurred_at: "2026-12-10T09:00:00Z", time_trusted: true, business_date: "2026-12-10", line_fingerprint: null,
    kind: "expense", kind_hint: null, status: "needs_review", merged_into_id: null, counterparty_key: null,
    counterparty_name: null, source_kind: "sms", counter_account: null, implied_leg: false, transfer_group_id: null,
    ...over,
  };
}

describe("refKey and fingerprintInput", () => {
  it("keys on account, ID, direction and leg (ADR-0017)", () => {
    const a = r({ id: "a", external_ref: "123" });
    expect(refKey(a)).not.toBeNull();
    expect(refKey(a)).toBe(refKey(r({ id: "b", external_ref: "123" })));
    expect(refKey(a)).not.toBe(refKey(r({ id: "c", external_ref: "123", direction: "in" })));
    expect(refKey(a)).not.toBe(refKey(r({ id: "d", external_ref: "123", ref_leg: "fee" })));
    expect(refKey(a)).not.toBe(refKey(r({ id: "e", external_ref: "123", account_id: AIRTEL })));
  });
  it("has no key without an ID or a known account", () => {
    expect(refKey(r({ id: "a" }))).toBeNull();
    expect(refKey(r({ id: "a", external_ref: "1", account_id: null }))).toBeNull();
  });
  it("normalises the instant, keeps the bigint exact and the balance optional", () => {
    const one = fingerprintInput("2026-12-10T12:00:00+03:00", 9_007_199_254_740_993n, "in", -5n);
    expect(one).toBe("v1|2026-12-10T09:00:00.000Z|9007199254740993|in|-5");
    expect(fingerprintInput("2026-12-10T09:00:00Z", 9_007_199_254_740_993n, "in", -5n)).toBe(one);
    expect(fingerprintInput("2026-12-10T09:00:00Z", 1n, "out", null)).toBe("v1|2026-12-10T09:00:00.000Z|1|out|");
    expect(() => fingerprintInput("yesterday", 1n, "out", null)).toThrow(RangeError);
    expect(() => fingerprintInput("2026-12-10T09:00:00Z", 0n, "out", null)).toThrow(RangeError);
  });
});

describe("exactMatch", () => {
  it("T12 + T13 shape: one ID, money out then back in → both are new", () => {
    const t12 = r({ id: "t12", external_ref: "555", direction: "out" });
    const t13 = r({ id: "t13", external_ref: "555", direction: "in" });
    expect(exactMatch(t13, [t12])).toEqual({ type: "insert" });
  });
  it("T15 + T16 shape behaves the same with different amounts", () => {
    const t15 = r({ id: "t15", external_ref: "777", direction: "in", amount_minor: 120_000n });
    const t16 = r({ id: "t16", external_ref: "777", direction: "out", amount_minor: 118_000n });
    expect(exactMatch(t16, [t15])).toEqual({ type: "insert" });
  });
  it("a movement and its split fee share ID and direction but are two rows", () => {
    const main = r({ id: "m", external_ref: "888" });
    const fee = r({ id: "f", external_ref: "888", ref_leg: "fee", amount_minor: 1_500n, kind: "fee" });
    expect(exactMatch(fee, [main])).toEqual({ type: "insert" });
  });
  it("a forwarded SMS and the statement line for one movement → attach", () => {
    const sms = r({ id: "sms", external_ref: "999", source_kind: "sms" });
    const line = r({ id: "line", external_ref: "999", source_kind: "statement" });
    expect(exactMatch(line, [sms])).toEqual({ type: "attach_to", id: "sms" });
  });
  it("same key, different amount or currency → review, never merged", () => {
    const old = r({ id: "old", external_ref: "999" });
    expect(exactMatch(r({ id: "n", external_ref: "999", amount_minor: 50_001n }), [old])).toEqual({ type: "review_ref_conflict", id: "old" });
    expect(exactMatch(r({ id: "n", external_ref: "999", currency: "KES" }), [old])).toEqual({ type: "review_ref_conflict", id: "old" });
  });
  it("attaches to the row a merged match now lives in", () => {
    const a = r({ id: "a", external_ref: "1", status: "merged", merged_into_id: "b" });
    const b = r({ id: "b" });
    expect(exactMatch(r({ id: "n", external_ref: "1" }), [a, b])).toEqual({ type: "attach_to", id: "b" });
  });
  it("falls back to the line fingerprint on the same account", () => {
    const fp = "f".repeat(64);
    const old = r({ id: "old", line_fingerprint: fp, source_kind: "statement" });
    expect(exactMatch(r({ id: "n", line_fingerprint: fp }), [old])).toEqual({ type: "attach_to", id: "old" });
    expect(exactMatch(r({ id: "n", line_fingerprint: fp, account_id: AIRTEL }), [old])).toEqual({ type: "insert" });
  });
});

describe("nameSimilarity and receiptMatch (domain.md §7)", () => {
  it("compares tokens after normalising, over the longer name", () => {
    expect(nameSimilarity("Kato Hardware Ltd", "KATO HARDWARE")).toBe(1);
    expect(nameSimilarity("Kato Hardware & Paints", "Kato Hardware")).toBeCloseTo(2 / 3);
    expect(nameSimilarity("Nakato Foods", "Kato Hardware")).toBe(0);
    expect(nameSimilarity("A B", "A B")).toBe(0); // 1-letter tokens are dropped
    expect(nameSimilarity(null, "Kato")).toBe(0);
  });

  const line = r({ id: "line", external_ref: "42", source_kind: "statement", counterparty_name: "Kato Hardware", business_date: "2026-12-10" });
  const receipt = (over: Partial<DedupeRow> = {}): DedupeRow =>
    r({ id: "rcpt", account_id: null, source_kind: "receipt", counterparty_name: "KATO HARDWARE LTD", ...over });

  it("no candidate → none", () => {
    expect(receiptMatch(receipt({ amount_minor: 49_999n }), [line])).toEqual({ type: "none" });
  });
  it("one candidate → the receipt merges into the statement row", () => {
    expect(receiptMatch(receipt(), [line])).toEqual({ type: "merge_into", id: "line" });
  });
  it("two candidates → ask", () => {
    const line2 = { ...line, id: "line2", external_ref: "43" };
    expect(receiptMatch(receipt(), [line, line2])).toEqual({ type: "ask", ids: ["line", "line2"] });
  });
  it("an unknown receipt account matches any account; a known one must agree", () => {
    expect(receiptMatch(receipt({ account_id: MTN }), [line]).type).toBe("merge_into");
    expect(receiptMatch(receipt({ account_id: AIRTEL }), [line]).type).toBe("none");
  });
  it("dates up to 2 days apart match, 3 don't", () => {
    expect(receiptMatch(receipt({ business_date: "2026-12-12" }), [line]).type).toBe("merge_into");
    expect(receiptMatch(receipt({ business_date: "2026-12-08" }), [line]).type).toBe("merge_into");
    expect(receiptMatch(receipt({ business_date: "2026-12-13" }), [line]).type).toBe("none");
  });
  it("an equal counterparty hash matches even when the names differ", () => {
    const keyed = { ...line, counterparty_key: "cp-hash" };
    expect(receiptMatch(receipt({ counterparty_name: "Shop by the taxi park", counterparty_key: "cp-hash" }), [keyed]).type).toBe("merge_into");
    expect(receiptMatch(receipt({ counterparty_name: "Shop by the taxi park" }), [keyed]).type).toBe("none");
  });
  it("a statement row absorbs a receipt that came first", () => {
    const stored = receipt({ id: "stored" });
    expect(receiptMatch({ ...line, id: "new" }, [stored])).toEqual({ type: "absorb", id: "stored" });
  });
});

describe("transferMatch (decisions 6, 7)", () => {
  // A11 + T01 shape: Airtel money sent to the owner's MTN; MTN received, each with its own ID.
  const a11 = r({ id: "a11", account_id: AIRTEL, external_ref: "A-1", direction: "out", kind: "transfer", kind_hint: "transfer", counter_account: "mobile_money" });
  const t01 = r({ id: "t01", account_id: MTN, external_ref: "M-1", direction: "in", kind: "sale", occurred_at: "2026-12-10T09:01:00Z" });

  it("an out and an in on two own accounts, one of them a transfer → link", () => {
    expect(transferMatch(t01, [a11], OWN)).toEqual({ type: "link", id: "a11" });
  });
  it("15 minutes apart links; 16 doesn't", () => {
    expect(transferMatch({ ...t01, occurred_at: "2026-12-10T09:15:00Z" }, [a11], OWN).type).toBe("link");
    expect(transferMatch({ ...t01, occurred_at: "2026-12-10T09:16:00Z" }, [a11], OWN).type).toBe("none");
  });
  it("an untrusted clock (AirtelCard, Q37) falls back to the same or the adjacent day", () => {
    const card = { ...t01, time_trusted: false, occurred_at: "2026-12-11T20:00:00Z", business_date: "2026-12-11" };
    expect(transferMatch(card, [a11], OWN).type).toBe("link");
    expect(transferMatch({ ...card, business_date: "2026-12-12" }, [a11], OWN).type).toBe("none");
  });
  it("neither side a transfer → no link", () => {
    expect(transferMatch(t01, [{ ...a11, kind: "expense", kind_hint: null }], OWN)).toEqual({ type: "none" });
  });
  it("same account, different amount or an account not owned → no link", () => {
    expect(transferMatch({ ...t01, account_id: AIRTEL }, [a11], OWN).type).toBe("none");
    expect(transferMatch({ ...t01, amount_minor: 50_001n }, [a11], OWN).type).toBe("none");
    expect(transferMatch({ ...t01, account_id: CARD }, [a11], OWN).type).toBe("none");
  });
  it("two partners → ask", () => {
    const other = { ...a11, id: "a12", account_id: CASH };
    expect(transferMatch(t01, [a11, other], OWN)).toEqual({ type: "ask", ids: ["a11", "a12"] });
  });
  it("no partner and one counter account of that kind → an implied leg there", () => {
    expect(transferMatch(a11, [], OWN)).toEqual({ type: "implied_leg", account_id: MTN });
    const toCash = { ...a11, counter_account: "cash" as const };
    expect(transferMatch(toCash, [], OWN)).toEqual({ type: "implied_leg", account_id: CASH });
  });
  it("no partner and an ambiguous or unknown counter account → review", () => {
    const fromCash = { ...a11, account_id: CASH };
    expect(transferMatch(fromCash, [], OWN)).toEqual({ type: "review" }); // MTN and Airtel are both mobile money
    expect(transferMatch({ ...a11, counter_account: null }, [], OWN)).toEqual({ type: "review" });
  });
  it("a real row replaces the matching implied leg", () => {
    const leg = r({ id: "leg", account_id: MTN, direction: "in", kind: "transfer", implied_leg: true, transfer_group_id: "g1" });
    const grouped = { ...a11, transfer_group_id: "g1" };
    expect(transferMatch(t01, [grouped, leg], OWN)).toEqual({ type: "replace_implied", id: "leg" });
    expect(transferMatch({ ...t01, direction: "out" }, [grouped, leg], OWN).type).toBe("none");
  });
});

describe("planBatch (decision 8)", () => {
  it("a statement listing T12 and T13 gives two rows", () => {
    const plan = planBatch([
      r({ id: "t12", external_ref: "555", source_kind: "statement" }),
      r({ id: "t13", external_ref: "555", direction: "in", source_kind: "statement" }),
    ], [], OWN);
    expect(plan.map((a) => a.op)).toEqual(["insert", "insert"]);
  });
  it("an SMS forwarded twice in one message gives one row", () => {
    const plan = planBatch([r({ id: "s1", external_ref: "9" }), r({ id: "s2", external_ref: "9" })], [], OWN);
    expect(plan[1]).toEqual({ row: "s2", op: "attach", to: "s1", receipt_matched: false });
  });
  it("keeps the input order", () => {
    const ids = ["c", "a", "b"];
    expect(planBatch(ids.map((id, i) => r({ id, external_ref: String(i) })), [], OWN).map((a) => a.row)).toEqual(ids);
  });
  it("a ref conflict is inserted for review without its ID", () => {
    const [act] = planBatch([r({ id: "n", external_ref: "9", amount_minor: 1n })], [r({ id: "old", external_ref: "9" })], OWN);
    expect(act).toMatchObject({ op: "insert", hard_rules: ["ref_conflict"], conflict_with: "old" });
  });
  it("mixed statement + SMS batch: attaches, links and replaces implied legs in order", () => {
    const smsStored = r({ id: "sms-1", external_ref: "M-7", source_kind: "sms" });
    const plan = planBatch([
      r({ id: "l1", external_ref: "M-7", source_kind: "statement" }), // the forwarded SMS's movement
      r({ id: "l2", account_id: AIRTEL, external_ref: "A-1", kind: "transfer", kind_hint: "transfer", counter_account: "mobile_money", source_kind: "statement" }),
      r({ id: "l3", account_id: MTN, external_ref: "M-8", direction: "in", kind: "sale", source_kind: "statement", occurred_at: "2026-12-10T09:05:00Z" }),
    ], [smsStored], OWN);
    expect(plan[0]).toEqual({ row: "l1", op: "attach", to: "sms-1", receipt_matched: false });
    expect(plan[1]).toMatchObject({ op: "insert", transfer: { type: "implied_leg", account_id: MTN } });
    expect(plan[2]).toMatchObject({ op: "insert", transfer: { type: "replace_implied", id: "l2#implied" } });
  });
  it("a receipt after its statement line attaches with receipt_matched", () => {
    const line = r({ id: "line", external_ref: "42", source_kind: "statement", counterparty_name: "Kato Hardware" });
    const plan = planBatch([r({ id: "rc", account_id: null, source_kind: "receipt", counterparty_name: "Kato Hardware" })], [line], OWN);
    expect(plan[0]).toEqual({ row: "rc", op: "attach", to: "line", receipt_matched: true });
  });
  it("two transfer partners → insert with multiple_duplicates and the choices", () => {
    const a = r({ id: "a", account_id: AIRTEL, kind: "transfer" });
    const b = r({ id: "b", account_id: CASH, kind: "transfer" });
    const [act] = planBatch([r({ id: "in", direction: "in", kind: "sale" })], [a, b].map((x) => ({ ...x, direction: "out" as const })), OWN);
    expect(act).toMatchObject({ op: "insert", hard_rules: ["multiple_duplicates"], ask: ["a", "b"] });
  });
});
