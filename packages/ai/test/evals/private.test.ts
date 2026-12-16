// B17 step 8: --private local adapters. No real samples are read here.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCsv, runPrivate } from "../../evals/private.ts";
import { EmptyAnswerLLM } from "../../evals/run.ts";

const OPTS = { llm: new EmptyAnswerLLM(), maxCalls: 5, rpm: 0, caps: { businessDailyMicroUsd: 1n, globalDailyMicroUsd: 1n } };

describe("parseCsv", () => {
  it("reads a header row, quoted cells with commas and doubled quotes", () => {
    const rows = parseCsv('a,b,c\n1,"x, y","say ""hi"""\n2,,z\n');
    expect(rows).toEqual([
      { a: "1", b: "x, y", c: 'say "hi"' },
      { a: "2", b: "", c: "z" },
    ]);
  });
});

describe("runPrivate", () => {
  it("reports nothing to score when the samples folder is missing or empty", async () => {
    const empty = mkdtempSync(join(tmpdir(), "kitabo-evals-"));
    try {
      for (const dir of [empty, join(empty, "missing")]) {
        const out = await runPrivate(dir, OPTS, () => [], "fake");
        expect(out.found).toBe(false);
        expect(out.report).toMatch(/no private samples/);
      }
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
