// `pnpm evals --private` (B17 step 8, plan decision 1): scores the real, git-ignored samples in
// evals/samples/ on this machine only. Report-only: it never gates, writes no results file, and
// prints metrics, counts and source IDs only — never document text, amounts, phone numbers or
// model output (SEC-35, rules/ai.md). Skips cleanly when the samples are absent (as in CI).
//
// Adapters (formats as the B11, B13 and B15 local tests read them):
//  - airtel/<name>.pdf + <name>.expected.csv → the deterministic Airtel parser; rows match by order.
//  - sms/sms-samples.txt ("[ID] Received: …" then the message) → extractText.
//  - categories.expected.csv (sample, ref, direction, kind, category_code, …) → kind and category labels.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CategoriseRow } from "../src/categorise/types.ts";
import { fromStatementCandidate, fromTextCandidate } from "../src/categorise/adapters.ts";
import { airtelPdfText } from "../src/extractors/airtel-pdf.ts";
import { extractText } from "../src/extractors/extract-text.ts";
import { readPdfText } from "../src/pdf/pdf-text.ts";
import { evaluateGate } from "./gate.ts";
import { formatReport } from "./report.ts";
import { aiDeps, categorised, EVAL_TODAY, EvalUsageStore, MeteredLLM, statusOf, type PipelineDeps } from "./run.ts";
import type { RunnerOptions } from "./run.ts";
import { scoreItems, type CaseRun, type ExpRow, type PredRow, type ScoreItem } from "./score.ts";
import type { Kind } from "@kitabo/domain";

/** A small CSV reader with quoted cells (labels may quote names with commas). */
export function parseCsv(text: string): Record<string, string>[] {
  const cells = (l: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i]!;
      if (q) {
        if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const [head, ...rows] = text.replace(/\r\n/g, "\n").trim().split("\n");
  if (head === undefined) return [];
  const cols = cells(head);
  return rows.map((r) => Object.fromEntries(cells(r).map((v, i) => [cols[i] ?? `col${i}`, v])));
}

interface Label { direction: string; kind: string; category: string }

function emptyRun(caseId: string, purpose: CaseRun["purpose"]): CaseRun {
  return { caseId, purpose, error: null, rows: [], intent: null, calls: 0, firstAttemptValid: null, retried: false, costMicroUsd: 0, latencyMs: 0, forbiddenFields: [] };
}

/** Fills calls, attempts, cost and the forbidden-key scan from the metered LLM and usage rows since `mark`. */
function meter(run: CaseRun, llm: MeteredLLM, usage: EvalUsageStore, mark: { calls: number; rows: number }, scan: (t: string) => string[]): void {
  const mine = usage.rows.slice(mark.rows);
  const firsts = mine.filter((r) => r.attempt === 1);
  run.calls = llm.calls - mark.calls;
  run.firstAttemptValid = firsts.length === 0 ? null : firsts.every((r) => r.outcome === "ok");
  run.retried = mine.some((r) => r.attempt === 2);
  run.costMicroUsd = Number(mine.reduce((s, r) => s + r.costMicroUsd, 0n));
  run.forbiddenFields = llm.caseTexts.flatMap(scan);
  llm.caseTexts = [];
}

export interface PrivateOutcome {
  found: boolean;
  report: string;
}

/** Runs every adapter whose files exist. Errors other than budget/429 propagate (harness error). */
export async function runPrivate(samples: string, opts: Pick<RunnerOptions, "llm" | "maxCalls" | "rpm" | "caps">, scan: (t: string) => string[], provider: string): Promise<PrivateOutcome> {
  const labelsFile = join(samples, "categories.expected.csv");
  const airtelDir = join(samples, "airtel");
  const smsFile = join(samples, "sms", "sms-samples.txt");
  const statements = existsSync(airtelDir) ? readdirSync(airtelDir).filter((f) => f.endsWith(".pdf") && existsSync(join(airtelDir, f.replace(/\.pdf$/, ".expected.csv")))) : [];
  if (statements.length === 0 && !existsSync(smsFile)) return { found: false, report: "no private samples (evals/samples/ is absent or empty): nothing to score" };

  const labels = new Map<string, Label>();
  if (existsSync(labelsFile)) {
    for (const l of parseCsv(readFileSync(labelsFile, "utf8"))) {
      labels.set(`${l["sample"]}:${l["ref"]}`, { direction: l["direction"] ?? "", kind: l["kind"] ?? "", category: l["category_code"] ?? "" });
    }
  }
  const llm = new MeteredLLM(opts.llm, { maxCalls: opts.maxCalls, rpm: opts.rpm, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), clock: () => performance.now() });
  const usage = new EvalUsageStore();
  const p: PipelineDeps = { llm, usage, caps: opts.caps };
  const stmtItems: ScoreItem[] = [];
  const smsItems: ScoreItem[] = [];
  let stopped: string | null = null;
  const guard = async (run: CaseRun, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) {
      const name = (e as Error).name;
      if (name === "BudgetSpent" || name === "CapReached" || (name === "AiTransportError" && (e as { status?: number }).status === 429)) { run.error = name; stopped = name; }
      else throw e;
    }
  };

  // ---- Airtel statements: deterministic parser, then categorise + confidence.
  for (const pdf of statements) {
    if (stopped) break;
    const name = pdf.replace(/\.pdf$/, "");
    const run = emptyRun(`private/airtel/${name}`, "statement_lines");
    const mark = { calls: llm.calls, rows: usage.rows.length };
    const exp: ExpRow[] = parseCsv(readFileSync(join(airtelDir, `${name}.expected.csv`), "utf8")).map((r, i) => {
      const ref = `${name}:row${String(i + 1).padStart(2, "0")}`;
      const credit = BigInt(r["credit_ugx"] || "0");
      const label = labels.get(ref);
      return {
        locator: { kind: "ref", ref }, amount_minor: credit > 0n ? credit : BigInt(r["debit_ugx"] || "0"), direction: credit > 0n ? "in" : "out",
        business_date: (r["occurred_at"] ?? "").slice(0, 10) || null, external_ref: r["transaction_id"] || null,
        kind: label?.kind ? (label.kind as Kind) : null, category: label?.category || null,
      };
    });
    const started = performance.now();
    await guard(run, async () => {
      const read = await readPdfText(new Uint8Array(readFileSync(join(airtelDir, pdf))));
      const ext = airtelPdfText(read.pages, { currencyExponent: 0 });
      const rows: CategoriseRow[] = ext.candidates.map((c, i) => fromStatementCandidate(c, { ref: `${name}:row${String(i + 1).padStart(2, "0")}`, provider: "airtel_money", currency: "UGX", account_kind: "mobile_money" }));
      const classes = await categorised(p, "00000000-0000-4000-8000-00000000e001", rows);
      const reconciled = ext.reconciliation === null ? null : ext.reconciliation.ok;
      run.rows = ext.candidates.map((c, i): PredRow => ({
        locator: { kind: "ref", ref: rows[i]!.ref }, amount_minor: c.amount_minor, direction: c.direction,
        business_date: c.occurred_local ? c.occurred_local.slice(0, 10) : null, external_ref: c.external_ref,
        kind: classes[i]!.kind, category: classes[i]!.category_code,
        status: statusOf(rows[i]!, classes[i]!, { instructionsSeen: ext.flags.instructions_seen, reconciled }),
      }));
    });
    run.latencyMs = Math.round(performance.now() - started);
    meter(run, llm, usage, mark, scan);
    stmtItems.push({ caseId: run.caseId, exp, run });
  }

  // ---- SMS: each labelled sample through extractText; categorised together at the end.
  if (existsSync(smsFile) && !stopped) {
    const run = emptyRun("private/sms", "text_message");
    const mark = { calls: llm.calls, rows: usage.rows.length };
    const lines = readFileSync(smsFile, "utf8").replace(/\r\n/g, "\n").split("\n");
    const exp: ExpRow[] = [];
    const pending: { ref: string; row: CategoriseRow; base: Omit<PredRow, "kind" | "category" | "status">; instructionsSeen: boolean }[] = [];
    const started = performance.now();
    await guard(run, async () => {
      for (let i = 0; i < lines.length; i++) {
        const h = /^\[([A-Z]\d{2})\] Received: (?:(\d{4}-\d{2}-\d{2})|not supplied)/.exec(lines[i]!);
        if (!h) continue;
        const ref = `sms:${h[1]}`;
        const label = labels.get(ref);
        if (!label) continue; // unlabelled samples aren't scored
        if (label.kind !== "") {
          exp.push({ locator: { kind: "ref", ref }, amount_minor: null, direction: label.direction === "in" || label.direction === "out" ? label.direction : null, business_date: null, external_ref: null, kind: label.kind as Kind, category: label.category || null });
        }
        const ext = await extractText(lines[i + 1] ?? "", { businessId: "00000000-0000-4000-8000-00000000e002", businessDate: h[2] ?? EVAL_TODAY, currency: "UGX" }, aiDeps(p));
        ext.candidates.forEach((c, k) => {
          const r = k === 0 ? ref : `${ref}#${k + 1}`;
          pending.push({
            ref: r, row: fromTextCandidate(c, { ref: r, sms_pattern: null, account_kind: c.provider ? "mobile_money" : null }),
            base: { locator: { kind: "ref", ref: r }, amount_minor: c.amount_minor, direction: c.direction, business_date: c.business_date, external_ref: c.external_ref },
            instructionsSeen: ext.flags.instructions_seen,
          });
        });
      }
      const classes = await categorised(p, "00000000-0000-4000-8000-00000000e002", pending.map((x) => x.row));
      run.rows = pending.map((x, i) => ({ ...x.base, kind: classes[i]!.kind, category: classes[i]!.category_code, status: statusOf(x.row, classes[i]!, { instructionsSeen: x.instructionsSeen, reconciled: null }) }));
    });
    run.latencyMs = Math.round(performance.now() - started);
    meter(run, llm, usage, mark, scan);
    smsItems.push({ caseId: run.caseId, exp, run });
  }

  const metrics = [];
  const scores = [];
  for (const [purpose, items] of [["statement_lines", stmtItems], ["text_message", smsItems]] as const) {
    if (items.length === 0) continue;
    const s = scoreItems(purpose, items);
    metrics.push(s.metrics);
    scores.push(...s.scores);
  }
  const all = [...stmtItems, ...smsItems];
  // Report-only: split "dev" keeps every accuracy row at "report"; nothing here gates.
  const gate = evaluateGate({ metrics, caseIds: all.map((x) => ({ id: x.caseId, purpose: x.run.purpose, split: "dev" as const })), runs: all.map((x) => x.run), baseline: null });
  const costMicroUsd = all.reduce((s, x) => s + x.run.costMicroUsd, 0);
  const header = `PRIVATE samples (local only; report-only, never gates; counts and metrics only) · ${statements.length} statement(s), ${smsItems.length ? "SMS file present" : "no SMS file"}, ${labels.size} labels`;
  return { found: true, report: `${header}\n${formatReport({ provider, split: "private", calls: llm.calls, costMicroUsd, stoppedBy: stopped }, gate, scores)}` };
}
