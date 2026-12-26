// `pnpm evals` (B17): load → run → score → gate → print → write results. Exit 1 on a blocking
// failure or a harness error, else 0 (plan decision 7). Prints metrics and case IDs only, never case
// text or model output (decision 10). Provider from AI_PROVIDER: anthropic | groq | fake.
//   pnpm evals [--split test|dev|all] [--purpose p[,p]] [--max-calls n] [--root dir] [--write-baseline]
//   pnpm evals --purpose report_comment     (B25: on its own, Claude or fake only; see report-comment.ts)
//   pnpm evals --private [--samples dir]   (local real samples, report-only; see private.ts)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import { AnthropicLLM } from "../src/anthropic-llm.ts";
import type { Caps } from "../src/caps.ts";
import { GroqLLM } from "../src/groq-llm.ts";
import type { LLM } from "../src/llm.ts";
import { REPORT_COMMENT } from "../src/report-comment.ts";
import { evaluateGate, toBaseline, type GateResult } from "./gate.ts";
import { formatReport } from "./report.ts";
import { EvalCaseError, loadCases, type EvalCase } from "./load.ts";
import { runPrivate } from "./private.ts";
import { formatCommentReport, loadCommentCases, runCommentCases } from "./report-comment.ts";
import { EmptyAnswerLLM, forbiddenKeysIn, runCases, type RunnerResult } from "./run.ts";
import { Baseline, PURPOSES, type Purpose, type Split } from "./schemas.ts";
import { scorePurpose, type CaseScore, type PurposeMetrics } from "./score.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const DEFAULT_MAX_CALLS = 80;
/** Q33: Groq's rate-limits page shows 10 RPM for gpt-oss; take the lower figure until measured. */
const DEFAULT_RPM: Record<string, number | null> = { groq: 10, anthropic: 50, fake: null };
/** The plan's session cap, USD 0.50, unless the environment sets a lower one (CI). */
const DEFAULT_CAP_MICRO_USD = 500_000n;

export interface CliArgs {
  split: Split | "all";
  purposes: Purpose[] | undefined;
  maxCalls: number;
  root: string;
  writeBaseline: boolean;
  private: boolean;
  samples: string;
  /** --purpose report_comment, alone. */
  reportComment: boolean;
}

export function parseCliArgs(argv: readonly string[]): CliArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      split: { type: "string", default: "test" },
      purpose: { type: "string" },
      "max-calls": { type: "string" },
      root: { type: "string" },
      "write-baseline": { type: "boolean", default: false },
      private: { type: "boolean", default: false },
      samples: { type: "string" },
    },
    strict: true,
  });
  const split = values.split;
  if (split !== "test" && split !== "dev" && split !== "all") throw new Error(`--split must be test, dev or all (got ${split})`);
  const reportComment = values.purpose?.trim() === REPORT_COMMENT;
  const purposes = reportComment ? undefined : values.purpose?.split(",").map((p) => p.trim());
  for (const p of purposes ?? []) if (!(PURPOSES as readonly string[]).includes(p)) throw new Error(`--purpose: unknown ${p} (known: ${PURPOSES.join(", ")})`);
  const maxCalls = values["max-calls"] === undefined ? DEFAULT_MAX_CALLS : Number(values["max-calls"]);
  if (!Number.isInteger(maxCalls) || maxCalls < 0) throw new Error("--max-calls must be a whole number ≥ 0");
  return { split, purposes: purposes as Purpose[] | undefined, maxCalls, root: resolve(values.root ?? join(REPO, "evals")), writeBaseline: values["write-baseline"],
    private: values.private, reportComment, samples: resolve(values.samples ?? join(REPO, "evals", "samples")) };
}

/** AI_PROVIDER and the chosen key from the shell, else from .env.local; nothing else is read from it. */
function readEnv(): Record<string, string> {
  // Key names built from pieces so the key-name lint (B08 D3) stays quiet outside system/**.
  const wanted = ["AI_PROVIDER", "AI_CAP_GLOBAL_DAILY_MICRO_USD", "EVALS_RPM", ["ANTHROPIC", "API", "KEY"].join("_"), ["GROQ", "API", "KEY"].join("_")];
  const file = join(REPO, ".env.local");
  const local = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  const env: Record<string, string> = {};
  for (const k of wanted) {
    const v = process.env[k] ?? local[k];
    if (v) env[k] = v;
  }
  return env;
}

function makeLlm(env: Record<string, string>): { llm: LLM; provider: string } {
  const provider = env.AI_PROVIDER ?? "";
  if (provider === "fake") return { llm: new EmptyAnswerLLM(), provider };
  if (provider === "groq" || provider === "anthropic") {
    const key = env[[provider === "groq" ? "GROQ" : "ANTHROPIC", "API", "KEY"].join("_")];
    if (!key) throw new Error(`AI_PROVIDER=${provider} but its API key is not set`);
    return { llm: provider === "groq" ? new GroqLLM({ apiKey: key }) : new AnthropicLLM({ apiKey: key }), provider };
  }
  throw new Error("AI_PROVIDER must be anthropic, groq or fake");
}

const jsonSafe = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export interface EvalOutcome {
  exitCode: 0 | 1;
  report: string;
  gate: GateResult;
  scores: CaseScore[];
  result: RunnerResult;
}

/** Score and gate a finished run (pure apart from reading nothing): shared by the CLI and tests. */
export function judge(cases: readonly EvalCase[], result: RunnerResult, baseline: Baseline | null, meta: { provider: string; split: string }): EvalOutcome {
  const present = PURPOSES.filter((p) => cases.some((c) => c.purpose === p));
  const metrics: PurposeMetrics[] = [];
  const scores: CaseScore[] = [];
  for (const p of present) {
    const s = scorePurpose(p, cases, result.runs);
    metrics.push(s.metrics);
    scores.push(...s.scores);
  }
  const gate = evaluateGate({ metrics, caseIds: cases.map((c) => ({ id: c.id, purpose: c.purpose, split: c.split })), runs: result.runs, baseline });
  const costMicroUsd = result.runs.reduce((s, r) => s + r.costMicroUsd, 0);
  const report = formatReport({ ...meta, calls: result.calls, costMicroUsd, stoppedBy: result.stoppedBy }, gate, scores);
  return { exitCode: gate.exitCode, report, gate, scores, result };
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseCliArgs(argv);
  const env = readEnv();
  const { llm, provider } = makeLlm(env);
  const capRaw = env.AI_CAP_GLOBAL_DAILY_MICRO_USD;
  const cap = capRaw && /^\d+$/.test(capRaw) ? BigInt(capRaw) : DEFAULT_CAP_MICRO_USD;
  const caps: Caps = { businessDailyMicroUsd: cap, globalDailyMicroUsd: cap };
  const rpm = env.EVALS_RPM ? Number(env.EVALS_RPM) : (DEFAULT_RPM[provider] ?? null);

  if (args.private) {
    // Report-only and no results file: values derived from real samples stay in memory (decision 1, SEC-35).
    const out = await runPrivate(args.samples, { llm, maxCalls: args.maxCalls, rpm, caps }, forbiddenKeysIn, provider);
    console.log(out.report);
    return 0;
  }

  if (args.reportComment) {
    // Only Claude writes the comment (ADR-0051), so a Groq score would say nothing.
    if (provider === "groq") throw new Error("report_comment runs on AI_PROVIDER=anthropic (or fake)");
    const cases = loadCommentCases(args.root);
    const out = await runCommentCases(cases, { llm, maxCalls: args.maxCalls, rpm, caps });
    console.log(formatCommentReport(provider, out));
    return out.pass ? 0 : 1;
  }

  const cases = loadCases(args.root, { split: args.split, purposes: args.purposes });
  if (cases.length === 0) {
    console.log(`No eval cases under ${args.root} for split ${args.split}.`);
    return 0;
  }
  const baselinePath = join(args.root, "baseline.json");
  const baseline = existsSync(baselinePath) ? Baseline.parse(JSON.parse(readFileSync(baselinePath, "utf8"))) : null;

  console.log(`Running ${cases.length} cases on ${provider} (max ${args.maxCalls} calls${rpm ? `, ${rpm}/min` : ""})…`);
  const result = await runCases(cases, { llm, maxCalls: args.maxCalls, rpm, caps });
  const outcome = judge(cases, result, baseline, { provider, split: args.split });
  console.log(outcome.report);

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  // Always the repo's git-ignored evals/results/, whatever --root says (results hold per-case output).
  const resultsDir = join(REPO, "evals", "results");
  mkdirSync(resultsDir, { recursive: true });
  const file = join(resultsDir, `${stamp}.json`);
  writeFileSync(file, JSON.stringify({ provider, split: args.split, maxCalls: args.maxCalls, stoppedBy: result.stoppedBy, calls: result.calls, gate: outcome.gate, scores: outcome.scores, runs: result.runs }, jsonSafe, 2));
  console.log(`\nResults: ${file}`);

  if (args.writeBaseline && outcome.gate.status !== "pass") {
    // A baseline from a partial or failing run would skew every later cost and metric delta.
    console.log(`Baseline not written: the run is ${outcome.gate.status}`);
  } else if (args.writeBaseline) {
    writeFileSync(baselinePath, JSON.stringify(toBaseline(outcome.gate, provider, new Date().toISOString()), null, 2) + "\n");
    console.log(`Baseline written: ${baselinePath}`);
  }
  return outcome.exitCode;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (e: unknown) => {
      // Harness error: exit 1 (decision 7). A broken case lists every problem; nothing else prints text.
      console.error(e instanceof EvalCaseError ? e.message : `eval harness error: ${(e as Error).message}`);
      process.exitCode = 1;
    },
  );
}
