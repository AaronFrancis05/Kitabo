// The categoriser's entry point (aip §6, B15 plan): own_account → business rules → country rules → model
// → default. Rows a rule decides never reach the model; the rest go in batches of ≤ 50, and a failed batch
// gives the default + model_failed. Output is in the caller's row order, one classification per row.
// Throws what run() throws (CapReached, AiTransportError), so the job defers or backs off; safe to repeat.
import { categoriseWithModel, emptyModelStats, type CategoriseCall, type CategoriseModelDeps, type ModelStageStats } from "./model.ts";
import { countUnusableBusinessRules, decideByRules, emptyRuleStats, orderBusinessRules } from "./rules.ts";
import type { CategoriseRow, Classification, RuleContext, RuleStats } from "./types.ts";

export type CategoriseStats = RuleStats & ModelStageStats & { rows: number; rule_decided: number; model_rows: number };

export interface CategoriseResult {
  /** Keyed by the caller's ref; same order as the input rows. */
  results: Array<{ ref: string; classification: Classification }>;
  stats: CategoriseStats;
}

export async function categoriseRows(
  deps: CategoriseModelDeps,
  rows: readonly CategoriseRow[],
  ctx: RuleContext,
  call: CategoriseCall,
): Promise<CategoriseResult> {
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.ref)) throw new Error(`categoriseRows: duplicate row ref ${JSON.stringify(r.ref)}`);
    seen.add(r.ref);
  }
  const ruleStats = emptyRuleStats();
  const modelStats = emptyModelStats();
  const ordered: RuleContext = { ...ctx, businessRules: orderBusinessRules(ctx.businessRules) };
  countUnusableBusinessRules(ordered.businessRules, ruleStats);

  const decided: Array<Classification | null> = rows.map((r) => decideByRules(r, ordered, ruleStats));
  const pending = rows.map((r, i) => ({ r, i })).filter(({ i }) => decided[i] === null);
  if (pending.length > 0) {
    const byModel = await categoriseWithModel(deps, pending.map((p) => p.r), ordered, call, modelStats);
    pending.forEach(({ i }, k) => { decided[i] = byModel[k]!; });
  }
  return {
    results: rows.map((r, i) => ({ ref: r.ref, classification: decided[i]! })),
    stats: { ...ruleStats, ...modelStats, rows: rows.length, rule_decided: rows.length - pending.length, model_rows: pending.length },
  };
}
