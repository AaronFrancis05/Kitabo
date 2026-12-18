// B21 step 5 · categorization_rules rows → BusinessRule (domain.md §9; aip §6 stage 1).
import { describe, expect, it } from "vitest";
import { toBusinessRules, type RuleRow } from "../../../src/system/books/rules.ts";
import type { CategoryRow } from "../../../src/system/books/store.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CATS: CategoryRow[] = [
  { id: uuid(1), code: "stock", name_en: "Stock", allowed_kinds: ["stock_purchase"], is_custom: false, archived_at: null },
  { id: uuid(2), code: "sales", name_en: "Sales", allowed_kinds: ["sale"], is_custom: false, archived_at: null },
];
const row = (p: Partial<RuleRow>): RuleRow => ({
  id: uuid(10), priority: 100, match: { counterparty_hash: "a".repeat(64) }, set_kind: "stock_purchase", set_category_id: uuid(1), ...p,
});

describe("toBusinessRules", () => {
  it("maps a counterparty rule to its kind and category code", () => {
    expect(toBusinessRules([row({})], CATS)).toEqual({
      rules: [{ id: uuid(10), priority: 100, match: { counterparty_hash: "a".repeat(64) }, set_kind: "stock_purchase", set_category_code: "stock" }],
      skipped: 0,
    });
  });
  it("turns amount bounds (strings in JSON) into bigint", () => {
    const r = toBusinessRules([row({ match: { amount_range: { currency: "UGX", min_minor: "1000", max_minor: null } } })], CATS);
    expect(r.rules[0]!.match.amount_range).toEqual({ currency: "UGX", min_minor: 1000n, max_minor: null });
  });
  it("skips, never widens: unknown key, null or unknown kind, foreign or missing category, a float bound", () => {
    const bad: RuleRow[] = [
      row({ match: { counterparty_hash: "x", colour: "red" } }),
      row({ set_kind: null }),
      row({ set_kind: "bribe" }),
      row({ set_category_id: uuid(99) }),
      row({ set_category_id: null }),
      row({ match: { amount_range: { currency: "UGX", min_minor: "10.5", max_minor: null } } }),
      row({ match: { direction: "sideways" } }),
    ];
    expect(toBusinessRules(bad, CATS)).toEqual({ rules: [], skipped: bad.length });
  });
});
