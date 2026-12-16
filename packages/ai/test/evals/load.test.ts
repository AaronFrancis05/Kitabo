// B17 step 1: case schemas + loader. A good fixture set loads; broken copies are rejected before any call.
import { cpSync, mkdtempSync, rmSync, unlinkSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EvalCaseError, loadCases } from "../../evals/load.ts";

const GOOD = join(import.meta.dirname, "fixtures", "good");
const tmpDirs: string[] = [];

function brokenCopy(mutate: (root: string) => void): string {
  const root = mkdtempSync(join(tmpdir(), "kitabo-evals-"));
  tmpDirs.push(root);
  cpSync(GOOD, root, { recursive: true });
  mutate(root);
  return root;
}

function problemsOf(root: string): readonly string[] {
  try {
    loadCases(root, { split: "all" });
  } catch (e) {
    if (e instanceof EvalCaseError) return e.problems;
    throw e;
  }
  throw new Error("expected EvalCaseError");
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("loadCases: good fixture set", () => {
  it("loads every case, injection first, with money as bigint", () => {
    const cases = loadCases(GOOD, { split: "all" });
    expect(cases.map((c) => c.id)).toEqual([
      "injection/test/text-confirm",
      "text_message/dev/question",
      "text_message/test/sale-plain",
      "categorise/test/rent-and-sale",
      "statement_lines/test/two-lines",
    ]);
    const sale = cases.find((c) => c.id === "text_message/test/sale-plain");
    if (sale?.purpose !== "text_message") throw new Error("missing case");
    expect(sale.expected.candidates[0]!.amount_minor).toBe(45000n);
    expect(sale.expected.candidates[0]!.external_ref).toBeNull();
    const stmt = cases.find((c) => c.purpose === "statement_lines");
    if (stmt?.purpose !== "statement_lines") throw new Error("missing case");
    expect(stmt.input.pages).toHaveLength(1);
    expect(stmt.expected.lines[1]!.balance_after_minor).toBe(130000n);
  });

  it("filters by split and purpose", () => {
    expect(loadCases(GOOD, { split: "test" }).map((c) => c.split)).not.toContain("dev");
    expect(loadCases(GOOD, { split: "all", purposes: ["categorise"] }).map((c) => c.purpose)).toEqual(["categorise"]);
  });

  it("splits statement pages on the page-break line", () => {
    const root = brokenCopy((r) => {
      const f = join(r, "statement_lines/test/two-lines/input.pages.txt");
      writeFileSync(f, readFileSync(f, "utf8") + "--- page break ---\nDate | Type\n");
    });
    const stmt = loadCases(root, { split: "test", purposes: ["statement_lines"] })[0];
    if (stmt?.purpose !== "statement_lines") throw new Error("missing case");
    expect(stmt.input.pages).toHaveLength(2);
  });
});

describe("loadCases: broken cases fail loudly", () => {
  it("rejects a float or negative amount", () => {
    const root = brokenCopy((r) => {
      const f = join(r, "text_message/test/sale-plain/expected.json");
      writeFileSync(f, readFileSync(f, "utf8").replace('"45000"', '"450.00"'));
    });
    expect(problemsOf(root)).toEqual([expect.stringMatching(/^text_message\/test\/sale-plain\/expected\.json: candidates\.0\.amount_minor: amount must be a positive integer/)]);
  });

  it("rejects a missing expected.json and a missing notes.md, listing both", () => {
    const root = brokenCopy((r) => {
      unlinkSync(join(r, "categorise/test/rent-and-sale/expected.json"));
      unlinkSync(join(r, "statement_lines/test/two-lines/notes.md"));
    });
    const problems = problemsOf(root);
    expect(problems).toContain("categorise/test/rent-and-sale: expected.json missing");
    expect(problems).toContain("statement_lines/test/two-lines: notes.md missing or empty (say why the case exists)");
  });

  it("rejects a span past the text, an unknown ref, an unknown purpose folder and a wrong injection input", () => {
    const root = brokenCopy((r) => {
      const t = join(r, "text_message/test/sale-plain/expected.json");
      writeFileSync(t, readFileSync(t, "utf8").replace(/"char_end": \d+/, '"char_end": 999'));
      const c = join(r, "categorise/test/rent-and-sale/expected.json");
      writeFileSync(c, readFileSync(c, "utf8").replace('"r2"', '"r9"'));
      mkdirSync(join(r, "receipts"));
      const i = join(r, "injection/test/text-confirm");
      unlinkSync(join(i, "input.txt"));
      writeFileSync(join(i, "input.pages.txt"), "a page\n");
    });
    const problems = problemsOf(root);
    expect(problems).toHaveLength(4);
    expect(problems).toContain("receipts: unknown purpose folder (known: injection, text_message, categorise, statement_lines)");
    expect(problems).toContain("injection/test/text-confirm: purpose text_message needs a text input, found pages");
    expect(problems).toContain("categorise/test/rent-and-sale/expected.json: ref r9 is not in input.json");
    expect(problems.some((p) => p.startsWith("text_message/test/sale-plain/expected.json: candidate 0 span ends past the text"))).toBe(true);
  });

  it("rejects bad JSON and an unknown field", () => {
    const root = brokenCopy((r) => {
      writeFileSync(join(r, "categorise/test/rent-and-sale/input.json"), "{ rows: ");
      const s = join(r, "statement_lines/test/two-lines/expected.json");
      writeFileSync(s, readFileSync(s, "utf8").replace('"reconciles": true', '"reconciles": true, "status": "confirmed"'));
    });
    const problems = problemsOf(root);
    expect(problems.some((p) => p.startsWith("categorise/test/rent-and-sale/input.json: not JSON"))).toBe(true);
    expect(problems.some((p) => p.startsWith("statement_lines/test/two-lines/expected.json:") && p.includes("status"))).toBe(true);
  });
});
