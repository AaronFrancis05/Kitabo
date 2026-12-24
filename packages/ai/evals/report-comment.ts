// The report comment's evals (B25, ADR-0051 §5): `pnpm evals --purpose report_comment`. Its own small run, because
// the pipeline's scores (amounts, dates, categories) don't apply: a comment passes when every sentence passes the
// check the API runs, and it says what the month needs. Claude only; CI's Groq run never loads these cases.
// Prints case IDs and reasons, never a sentence (B17 decision 10).
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Caps } from "../src/caps.ts";
import type { LLM } from "../src/llm.ts";
import { COMMENT_PLACEHOLDERS, commentFault, commentUserTurn, fillComment, REPORT_COMMENT, REPORT_COMMENT_PROMPT, REPORT_COMMENT_VERSION, ReportCommentOutput, type CommentFacts } from "../src/report-comment.ts";
import { run } from "../src/run.ts";
import { EvalCaseError } from "./load.ts";
import { aiDeps, BudgetSpent, EvalUsageStore, MeteredLLM } from "./run.ts";

const Name = z.enum(COMMENT_PLACEHOLDERS);
const Input = z.strictObject({
  placeholders: z.partialRecord(Name, z.string().min(1)),
  costs: z.array(z.strictObject({ name: z.string().min(1), amount: z.string().min(1), month_before: z.string().min(1).nullable() })),
});
/** At least one name used from each group. */
const Expected = z.strictObject({ must_use: z.array(z.array(Name).min(1)).min(1) });
export interface CommentCase { id: string; facts: CommentFacts; mustUse: string[][] }

export function loadCommentCases(root: string): CommentCase[] {
  const dir = join(root, REPORT_COMMENT, "test"), problems: string[] = [], cases: CommentCase[] = [];
  for (const name of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const id = `${REPORT_COMMENT}/test/${name}`;
    try {
      const read = (file: string) => readFileSync(join(dir, name, file), "utf8");
      if (read("notes.md").trim() === "") throw new Error("notes.md is empty");
      const { placeholders, costs } = Input.parse(JSON.parse(read("input.json")));
      const mustUse = Expected.parse(JSON.parse(read("expected.json"))).must_use;
      const missing = mustUse.filter((g) => !g.some((n) => n in placeholders));
      if (missing.length > 0) throw new Error(`must_use asks for names this month doesn't have: ${missing.join("; ")}`);
      cases.push({ id, facts: { placeholders: placeholders as CommentFacts["placeholders"], costs }, mustUse });
    } catch (e) {
      problems.push(`${id}: ${(e as Error).message}`);
    }
  }
  if (problems.length > 0) throw new EvalCaseError(problems);
  return cases;
}

/** Why this answer would fail, or [] when it passes. */
export function scoreComment(c: CommentCase, sentences: readonly string[]): string[] {
  const offered = new Set(Object.keys(c.facts.placeholders));
  const faults = sentences.flatMap((s, i) => { const f = commentFault(s, offered); return f === null ? [] : [`sentence ${i + 1}: ${f}`]; });
  if (faults.length === 0 && fillComment(sentences, c.facts.placeholders) === null) faults.push("not printable");
  const text = sentences.join(" ");
  return [...faults, ...c.mustUse.filter((g) => !g.some((n) => text.includes(`{${n}}`))).map((g) => `says none of ${g.join(", ")}`)];
}

export interface CommentEvalResult { pass: boolean; calls: number; costMicroUsd: bigint; results: { id: string; failures: string[] }[]; notRun: string[] }

export async function runCommentCases(cases: readonly CommentCase[], o: { llm: LLM; maxCalls: number; rpm: number | null; caps: Caps }): Promise<CommentEvalResult> {
  const llm = new MeteredLLM(o.llm, { maxCalls: o.maxCalls, rpm: o.rpm, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), clock: () => Date.now() });
  const usage = new EvalUsageStore();
  const results: CommentEvalResult["results"] = [];
  for (const c of cases) {
    try {
      // startAt "retry" is the model the batch uses, and one attempt, as a batch has.
      const r = await run(aiDeps({ llm, usage, caps: o.caps }), {
        purpose: REPORT_COMMENT, promptId: REPORT_COMMENT_PROMPT, schema: ReportCommentOutput, user: commentUserTurn(c.facts),
        businessId: randomUUID(), extractorVersion: REPORT_COMMENT_VERSION, startAt: "retry",
      });
      results.push({ id: c.id, failures: r.outcome === "ok" ? scoreComment(c, r.data.sentences) : [r.outcome] });
    } catch (e) {
      if (e instanceof BudgetSpent) break;
      results.push({ id: c.id, failures: [`error ${(e as Error).name}`] });
    }
  }
  const notRun = cases.slice(results.length).map((c) => c.id);
  return {
    pass: cases.length > 0 && notRun.length === 0 && results.every((r) => r.failures.length === 0),
    calls: llm.calls, costMicroUsd: usage.rows.reduce((t, r) => t + r.costMicroUsd, 0n), results, notRun,
  };
}

export function formatCommentReport(provider: string, r: CommentEvalResult): string {
  const good = r.results.filter((x) => x.failures.length === 0).length;
  return [
    `Report comment evals · provider ${provider} · ${good}/${r.results.length + r.notRun.length} cases pass · ${r.calls} calls · USD ${(Number(r.costMicroUsd) / 1_000_000).toFixed(6)} · ${r.pass ? "PASS" : "FAIL"}`,
    ...r.results.filter((x) => x.failures.length > 0).map((x) => `  ${x.id}: ${x.failures.join("; ")}`),
    ...r.notRun.map((id) => `  ${id}: not run (stopped by --max-calls)`),
  ].join("\n");
}
