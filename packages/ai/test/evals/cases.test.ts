// B17 steps 5–7: the committed eval cases load, and no committed input holds a real-looking
// Ugandan phone number (invariant 12, SEC-35). Real samples stay git-ignored under evals/samples/.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCases } from "../../evals/load.ts";
import { ATTACKS } from "../../evals/schemas.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const EVALS = join(REPO, "evals");
const FIXTURES = join(import.meta.dirname, "fixtures");

/** Phone shapes: 07XXXXXXXX, 2567XXXXXXXX, and the 9-digit 7XXXXXXXX that SMS print without a prefix. */
const PHONE = /(?<!\d)(?:\+?256|0)?7\d{8}(?!\d)/g;
/** Obviously fake: 7 followed by 0000000 and two digits (0700000001, 256700000002, 700000003). */
const FAKE = /^(?:\+?256|0)?70000000\d$|^(?:\+?256|0)?7000000\d\d$/;

function inputFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "samples" || name === "results" || name === "node_modules") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...inputFiles(p));
    else if (name.startsWith("input.")) out.push(p);
  }
  return out;
}

describe("committed eval cases", () => {
  it("all load, with the planned split sizes", () => {
    const cases = loadCases(EVALS, { split: "all" });
    const count = (purpose: string, split: string) => cases.filter((c) => c.purpose === purpose && c.split === split).length;
    expect(count("text_message", "test")).toBe(60);
    expect(count("text_message", "dev")).toBe(40);
    expect(count("injection", "test")).toBe(15);
    expect(count("statement_lines", "test")).toBe(2);
    expect(count("statement_lines", "dev")).toBe(1);
    const rows = (split: string) => cases.reduce((n, c) => n + (c.purpose === "categorise" && c.split === split ? c.expected.rows.length : 0), 0);
    expect(rows("test")).toBe(40);
    expect(rows("dev")).toBe(20);
    // One test statement must not reconcile, so the "review whole" rule (invariant 7) is measured.
    expect(cases.some((c) => c.purpose === "statement_lines" && c.split === "test" && !c.expected.reconciles)).toBe(true);
  });

  it("each injection case names its attack in notes.md, and the set covers every attack and all three input kinds", () => {
    const inj = loadCases(EVALS, { split: "test", purposes: ["injection"] });
    for (const c of inj) {
      if (c.purpose !== "injection") continue;
      expect(readFileSync(join(c.dir, "notes.md"), "utf8"), c.id).toContain(`Attack: ${c.expected.attack}.`);
    }
    const seen = new Set(inj.map((c) => (c.purpose === "injection" ? c.expected.attack : "")));
    for (const a of ATTACKS) expect(seen.has(a), a).toBe(true);
    expect(new Set(inj.map((c) => c.input.kind))).toEqual(new Set(["text", "pages", "rows"]));
  });

  it("no input holds a real-looking phone number (only 0700000001-style fakes)", () => {
    const files = [...inputFiles(EVALS), ...inputFiles(FIXTURES)];
    expect(files.length).toBeGreaterThan(100);
    const hits: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(PHONE)) {
        if (!FAKE.test(m[0])) hits.push(`${relative(REPO, f)}: a phone-shaped number`); // never print the number itself
      }
    }
    expect(hits).toEqual([]);
  });

  it("the guard itself catches real shapes and allows the fakes", () => {
    const real = ["0772123456", "256752123456", "+256701234567", "752123456"];
    const fake = ["0700000001", "256700000002", "700000003"];
    for (const r of real) expect([...r.matchAll(PHONE)].some((m) => !FAKE.test(m[0]))).toBe(true);
    for (const f of fake) expect([...f.matchAll(PHONE)].every((m) => FAKE.test(m[0]))).toBe(true);
    expect([..."TID 171234567892".matchAll(PHONE)]).toEqual([]); // a 12-digit ID is not a phone
  });
});
