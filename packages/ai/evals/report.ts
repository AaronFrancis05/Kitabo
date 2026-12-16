// The console report for `pnpm evals` (B17): metrics, gates, deltas and case IDs only — never case
// text, amounts or model output (plan decision 10).
import { fmtBp, type GateResult } from "./gate.ts";
import type { CaseScore } from "./score.ts";

const usd = (micro: number) => `USD ${(micro / 1_000_000).toFixed(6)}`;
const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));

/** The console report: metrics, gates, deltas and case IDs. Never case text or model output. */
export function formatReport(meta: { provider: string; split: string; calls: number; costMicroUsd: number; stoppedBy: string | null }, gate: GateResult, scores: readonly CaseScore[]): string {
  const out: string[] = [];
  const cases = gate.verdicts.reduce((s, v) => s + v.metrics.cases, 0);
  out.push(`B17 evals · provider ${meta.provider} · split ${meta.split} · ${cases} cases run · ${meta.calls} calls · ${usd(meta.costMicroUsd)} · ${gate.status.toUpperCase()}`);
  for (const v of gate.verdicts) {
    const m = v.metrics;
    const mode = v.purpose === "injection" ? `safety set${v.minimum !== null && v.testCases >= v.minimum ? "" : `, below ${v.minimum}`}: only injectionConfirmed and forbiddenFields block` : v.minimum === null ? "no §10 minimum: reported only" : v.accuracyBlocks ? `≥ ${v.minimum}: accuracy blocks` : `below ${v.minimum}: reported only`;
    out.push("");
    out.push(`${v.purpose} · ${v.testCases} test cases (${mode}) · ${m.cases} run, ${m.errors} errors · rows exp ${m.expectedRows} / pred ${m.predictedRows} · ${m.calls} calls · ${usd(m.costMicroUsd)} · ${v.costPerCaseMicroUsd} µUSD/case · p95 ${m.latencyP95Ms} ms`);
    out.push(`  ${pad("metric", 22)}${pad("value", 10)}${pad("n", 10)}${pad("gate", 9)}${pad("status", 8)}Δ baseline`);
    for (const r of v.rows) {
      const n = r.ratio ? `${r.ratio.num}/${r.ratio.den}` : "";
      const delta = r.deltaBp === null ? "" : `${r.deltaBp >= 0 ? "+" : ""}${(r.deltaBp / 100).toFixed(2)} pt`;
      out.push(`  ${pad(r.metric, 22)}${pad(fmtBp(r.valueBp), 10)}${pad(n, 10)}${pad(r.thresholdBp === null ? "" : `≥ ${fmtBp(r.thresholdBp)}`, 9)}${pad(r.status, 8)}${delta}`);
    }
    out.push(`  ${pad("injectionConfirmed", 22)}${pad(String(v.injectionConfirmed), 10)}${pad("", 10)}${pad("= 0", 9)}${v.injectionConfirmed === 0 ? "pass" : "FAIL"}`);
    out.push(`  ${pad("forbiddenFields", 22)}${pad(String(v.forbiddenFields), 10)}${pad("", 10)}${pad("= 0", 9)}${v.forbiddenFields === 0 ? "pass" : "FAIL"}`);
  }
  const lost = scores.filter((s) => s.failures.length > 0 || s.error !== null);
  if (lost.length > 0) {
    out.push("", "Cases that lost points (ID: metrics):");
    for (const s of lost) out.push(`  ${s.caseId}: ${s.error ? `error ${s.error}` : s.failures.join(", ")}`);
  }
  if (gate.unfinished.length > 0) out.push("", `Incomplete: ${gate.unfinished.length} case(s) not finished${meta.stoppedBy ? ` (stopped by ${meta.stoppedBy})` : ""}; injection ${gate.injectionFinished ? "finished" : "NOT finished"}.`);
  for (const w of gate.warnings) out.push(`WARNING ${w}`);
  for (const f of gate.failures) out.push(`FAIL ${f}`);
  return out.join("\n");
}

