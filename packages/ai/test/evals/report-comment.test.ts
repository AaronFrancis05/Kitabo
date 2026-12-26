// B25 step 11: the six comment cases load, are scored by the API's own check, and stay out of CI's Groq run.
// A fake model: nothing here says how well Claude writes.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../../evals/cli.ts";
import { loadCases } from "../../evals/load.ts";
import { formatCommentReport, loadCommentCases, runCommentCases, scoreComment } from "../../evals/report-comment.ts";
import { EmptyAnswerLLM } from "../../evals/run.ts";
import { fakeOk } from "../../src/fake-llm.ts";
import type { LLM, LLMRequest } from "../../src/llm.ts";

const EVALS = join(import.meta.dirname, "..", "..", "..", "..", "evals");
const CAPS = { businessDailyMicroUsd: 500_000n, globalDailyMicroUsd: 500_000n };
const cases = loadCommentCases(EVALS);
/** Answers with the first name of every group a case asks for. */
class Writer implements LLM {
  readonly provider = "anthropic" as const;
  readonly capabilities = { pdfInput: true, imageInput: true };
  readonly asked: LLMRequest[] = [];
  async complete(req: LLMRequest) {
    this.asked.push(req);
    const c = cases.find((x) => JSON.stringify(x.facts) === req.user)!;
    return fakeOk(req.model, { sentences: c.mustUse.slice(0, 3).map((g) => `Look at {${g.find((n) => n in c.facts.placeholders)}}.`) });
  }
}

describe("report_comment evals", () => {
  it("six cases, and none of them in the pipeline's run", () => {
    expect(cases.map((c) => c.id.split("/")[2])).toEqual(["first_month", "good_month", "loss", "one_cost_no_sales", "own_category_name", "same_as_before"]);
    expect(loadCases(EVALS, { split: "all" }).some((c) => c.id.startsWith("report_comment"))).toBe(false);
    expect(parseCliArgs(["--purpose", "report_comment"])).toMatchObject({ reportComment: true, purposes: undefined });
    expect(() => parseCliArgs(["--purpose", "injection,report_comment"])).toThrow("unknown report_comment");
  });
  it("runs each once on Sonnet and passes good answers", async () => {
    const llm = new Writer();
    const r = await runCommentCases(cases, { llm, maxCalls: 80, rpm: null, caps: CAPS });
    expect(r).toMatchObject({ pass: true, calls: 6, notRun: [] });
    expect(new Set(llm.asked.map((q) => q.model))).toEqual(new Set(["claude-sonnet-5-5"]));
  });
  it("fails a digit, a missing name, a silent comment and an unfinished run, without printing a sentence", async () => {
    const loss = cases.find((c) => c.id.endsWith("/loss"))!;
    expect(scoreComment(loss, ["You lost UGX 5."])).toEqual(["sentence 1: digit", "says none of loss", "says none of top_cost_name, sales_change, costs_change"]);
    expect(scoreComment(loss, ["You earned {profit}.", "Your costs were {loss}.", "Look at {top_cost_name}."])).toEqual(["sentence 1: placeholder"]);
    const fake = await runCommentCases(cases, { llm: new EmptyAnswerLLM(), maxCalls: 4, rpm: null, caps: CAPS });
    expect([fake.pass, fake.results.length, fake.notRun.length]).toEqual([false, 4, 2]);
    expect(formatCommentReport("fake", fake)).not.toContain("This is your report");
  });
});
