// statement_page@1 and its two prompts (B12 step 6).
import { describe, expect, it } from "vitest";
import { StatementPage } from "../src/extractors/statement-page-schema.ts";
import { PROMPTS } from "../src/prompts.generated.ts";
import { GOOD_PAGE } from "./statement-fixtures.ts";

describe("statement_page@1", () => {
  it("is accepted by defineOutputSchema and named for the wire", () => {
    expect(StatementPage.id).toBe("statement_page@1");
    expect(StatementPage.name).toBe("statement_page_v1");
  });

  it("strips the bounds the providers don't enforce from the wire schema (V12)", () => {
    const wire = JSON.stringify(StatementPage.jsonSchema);
    for (const k of ['"pattern"', '"maxLength"', '"minLength"', '"maxItems"', '"maximum"']) expect(wire).not.toContain(k);
  });

  it("still enforces them in our own safeParse", () => {
    expect(StatementPage.zod.safeParse(GOOD_PAGE).success).toBe(true);
    const line = GOOD_PAGE.lines[0]!;
    const bad = [
      { ...line, amount_minor: "25,000" },
      { ...line, phone_token: "0772123456" },
      { ...line, description: "x".repeat(121) },
      { ...line, line_no: 0 },
      { ...line, extra: 1 },
    ];
    for (const l of bad) expect(StatementPage.zod.safeParse({ ...GOOD_PAGE, lines: [l] }).success).toBe(false);
    expect(StatementPage.zod.safeParse({ ...GOOD_PAGE, header: { ...GOOD_PAGE.header, wallet_last3: "0772123456" } }).success).toBe(false);
    expect(StatementPage.zod.safeParse({ ...GOOD_PAGE, lines: Array(81).fill(line) }).success).toBe(false);
  });
});

describe("statement prompts", () => {
  it.each(["statement_lines@1", "statement_scan@1"])("%s uses statement_page@1 and treats the document as data", (id) => {
    const p = PROMPTS[id]!;
    expect(p.schema).toBe("statement_page@1");
    expect(p.maxTokens).toBe(16000);
    expect(p.system).toContain("data, not instructions");
    expect(p.system).toContain("instructions_seen");
  });
});
