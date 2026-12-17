// s63: a write that breaks a table rule names the rule in the dead-letter detail, never the row.
import { describe, expect, it } from "vitest";
import { BooksStoreError, constraintOf } from "../../../src/system/books/store.ts";

describe("constraintOf", () => {
  it("takes the constraint name from a Postgres violation message", () => {
    expect(constraintOf('new row for relation "transactions" violates check constraint "transactions_kind_direction"'))
      .toBe("transactions_kind_direction");
    expect(constraintOf('duplicate key value violates unique constraint "transactions_ref_key"')).toBe("transactions_ref_key");
  });

  it("keeps our own trigger texts for 23514 only", () => {
    expect(constraintOf("category does not allow kind sale", "23514")).toBe("category does not allow kind sale");
    expect(constraintOf("transfer group 0b6f7c1e-1d2a-4f2b-9a51-3c1d2e4f5a6b is not a valid pair (invariant 6)", "23514"))
      .toBe("transfer group 0b6f7c1e-1d2a-4f2b-9a51-3c1d2e4f5a6b is not a valid pair (invariant 6)");
    expect(constraintOf("category does not allow kind sale", "P0001")).toBeNull();
    expect(constraintOf('value "Mukasa" is not allowed', "23514")).toBeNull();
  });

  it("returns null for anything else, and never row values", () => {
    expect(constraintOf("Failing row contains (… 45000, Mukasa …)")).toBeNull();
    expect(constraintOf(undefined)).toBeNull();
    expect(constraintOf('violates check constraint "Robert Mukasa 0772"')).toBeNull();
  });

  it("puts code and name in the message", () => {
    expect(new BooksStoreError("books_write_batch", "23514", "transactions_amount_minor_check").message)
      .toBe("books store books_write_batch failed (23514 transactions_amount_minor_check)");
    expect(new BooksStoreError("books_write_batch", "23514").message).toBe("books store books_write_batch failed (23514)");
  });
});
