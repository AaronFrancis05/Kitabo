// Model stage of the categoriser (aip §6 step 3, B15 plan decisions 10–12). Rows the rules didn't decide go
// to run() in batches of ≤ 50 under prompt categorise@1. Every answer is checked by code and never trusted
// (invariant 10): unknown refs are dropped; a missing row, or a failed, refused or invalid call, gives the
// default + model_failed; a duplicate answer or a code/kind the business's list doesn't allow gives the
// default + model_choice_invalid; instructions_seen marks every row of its batch. The model only ever
// proposes a kind and a category: never a confidence, a status, an account or a tenant.
// The user turn holds batch-local refs (r1…r50), the rows as JSON inside wrapDocument(), and the business's
// custom category codes and names; no business name, owner, raw phone or date (ADR-0012, invariant 12).
import { ugMsisdn } from "@kitabo/country-packs";
import { wrapDocument, type RandomBytes } from "../document.ts";
import { PhoneTokeniser, type PhonePattern } from "../phone-tokens.ts";
import { run, type AiDeps } from "../run.ts";
import type { HardRule } from "./confidence.ts";
import { categoryAllows, type CategoryChoice } from "./pack.ts";
import { classifyFee, defaultClassification, RULE_TEXT_MAX } from "./rules.ts";
import { Categorise, CATEGORISE_BATCH_MAX, MAX_ALTERNATIVES, type CategoriseOutput } from "./schema.ts";
import type { CategoriseRow, Classification, RuleContext } from "./types.ts";

export const CATEGORISE_PROMPT = "categorise@1";
/** Recorded as ai_usage.extractor_version for categoriser calls. */
export const CATEGORISER_VERSION = "categoriser@1.0.0";
/** Longest custom category name sent; owner-written text, kept to one line. */
export const CUSTOM_NAME_MAX = 60;

export interface CategoriseModelDeps extends AiDeps {
  /** For the document nonce; tests pass a fixed source. */
  randomBytes?: RandomBytes;
}

/** Who the call is for (from the job row, never from the model) and what the business has added. */
export interface CategoriseCall {
  businessId: string;
  sourceId?: string | null;
  job?: { queue: string; msgId: number } | null;
  /** The business's own (non-pack, non-archived) categories, for the user turn. */
  customCategories: ReadonlyArray<{ code: string; name: string }>;
  /** The country pack's mobile-number pattern; defaults to Uganda's. */
  msisdn?: PhonePattern;
}

export interface ModelStageStats {
  model_calls: number;
  /** Batches that ended refused, invalid or truncated. */
  model_batches_failed: number;
  /** Answer rows whose ref was not in the batch (dropped). */
  model_unknown_refs: number;
  model_missing_rows: number;
  model_duplicate_rows: number;
  model_choice_invalid: number;
  model_alternatives_dropped: number;
}

export function emptyModelStats(): ModelStageStats {
  return {
    model_calls: 0, model_batches_failed: 0, model_unknown_refs: 0, model_missing_rows: 0,
    model_duplicate_rows: 0, model_choice_invalid: 0, model_alternatives_dropped: 0,
  };
}

/** One line, bounded: owner-written or document text that goes into the user turn. */
function oneLine(s: string, max: number): string {
  return s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim().slice(0, max);
}

/** The JSON row the model sees. Only what aip §6 lists; phones re-tokenised as a second line of defence. */
export function modelRowPayload(row: CategoriseRow, ref: string, tokeniser: PhoneTokeniser) {
  const name = row.counterparty.name === null ? null : tokeniser.tokenise(oneLine(row.counterparty.name, RULE_TEXT_MAX));
  return {
    ref,
    direction: row.direction,
    amount_text: oneLine(row.amount_text, 40),
    description: tokeniser.tokenise(oneLine(row.description, RULE_TEXT_MAX)),
    counterparty: name ?? row.counterparty.phone_token,
    provider_txn_type: row.provider_txn_type,
    account_kind: row.account_kind,
  };
}

/** The user turn: custom categories, then the rows as JSON inside a document element. */
export function categoriseUserTurn(
  rows: readonly CategoriseRow[],
  refs: readonly string[],
  call: Pick<CategoriseCall, "customCategories" | "msisdn">,
  bytes?: RandomBytes,
): string {
  const custom = call.customCategories.map((c) => `- ${c.code}: ${oneLine(c.name, CUSTOM_NAME_MAX)}`);
  const tokeniser = new PhoneTokeniser(call.msisdn ?? ugMsisdn);
  const payload = rows.map((r, i) => modelRowPayload(r, refs[i]!, tokeniser));
  return `Custom categories:\n${custom.length > 0 ? custom.join("\n") : "none"}\n\n${wrapDocument(JSON.stringify(payload), bytes)}`;
}

const same = (a: CategoryChoice, b: CategoryChoice) => a.kind === b.kind && a.category_code === b.category_code;

/** Checks one batch's validated output against the batch and the business's list. Exported for tests. */
export function applyModelOutput(
  rows: readonly CategoriseRow[],
  refs: readonly string[],
  out: CategoriseOutput,
  ctx: RuleContext,
  promptVersion: string,
  stats: ModelStageStats,
): Classification[] {
  const index = new Map(refs.map((r, i) => [r, i]));
  const answers = new Map<number, CategoriseOutput["rows"][number]>();
  const duplicated = new Set<number>();
  for (const a of out.rows) {
    const i = index.get(a.ref);
    if (i === undefined) { stats.model_unknown_refs++; continue; }
    if (answers.has(i)) { duplicated.add(i); continue; }
    answers.set(i, a);
  }
  const batchHard: HardRule[] = out.flags.instructions_seen ? ["instructions_seen"] : [];
  const fallback = (row: CategoriseRow, why: HardRule): Classification => ({
    ...defaultClassification(row, ctx, [why, ...batchHard]),
    prompt_version: promptVersion,
  });

  return rows.map((row, i) => {
    const a = answers.get(i);
    if (a === undefined) { stats.model_missing_rows++; return fallback(row, "model_failed"); }
    if (duplicated.has(i)) { stats.model_duplicate_rows++; return fallback(row, "model_choice_invalid"); }
    const main: CategoryChoice = { kind: a.kind, category_code: a.category_code };
    if (!categoryAllows(ctx.categories, main, row.direction)) { stats.model_choice_invalid++; return fallback(row, "model_choice_invalid"); }
    const alternatives: CategoryChoice[] = [];
    for (const alt of a.alternatives) {
      const c = { kind: alt.kind, category_code: alt.category_code };
      if (alternatives.length < MAX_ALTERNATIVES && categoryAllows(ctx.categories, c, row.direction) && !same(c, main) && !alternatives.some((x) => same(x, c))) {
        alternatives.push(c);
      } else stats.model_alternatives_dropped++;
    }
    return {
      kind: main.kind,
      category_code: main.category_code,
      category_source: "model",
      rule_id: null,
      alternatives,
      fee: classifyFee(row, ctx),
      // The model can't know the other account; B16 pairs the leg (invariant 6).
      counter_account: null,
      hard_rules: [...batchHard],
      prompt_version: promptVersion,
    };
  });
}

/**
 * Classifies rows with the model, ≤ 50 per call, in order. Throws only what run() throws (CapReached → the
 * job defers, AiTransportError → it backs off); the whole call is safe to repeat (pure apart from run()).
 */
export async function categoriseWithModel(
  deps: CategoriseModelDeps,
  rows: readonly CategoriseRow[],
  ctx: RuleContext,
  call: CategoriseCall,
  stats: ModelStageStats,
): Promise<Classification[]> {
  const out: Classification[] = [];
  for (let start = 0; start < rows.length; start += CATEGORISE_BATCH_MAX) {
    const batch = rows.slice(start, start + CATEGORISE_BATCH_MAX);
    const refs = batch.map((_, i) => `r${i + 1}`);
    stats.model_calls++;
    const r = await run<CategoriseOutput>(deps, {
      purpose: "categorise",
      promptId: CATEGORISE_PROMPT,
      schema: Categorise,
      user: categoriseUserTurn(batch, refs, call, deps.randomBytes),
      businessId: call.businessId,
      sourceId: call.sourceId ?? null,
      job: call.job ?? null,
      extractorVersion: CATEGORISER_VERSION,
    });
    if (r.outcome !== "ok") {
      stats.model_batches_failed++;
      for (const row of batch) out.push({ ...defaultClassification(row, ctx, ["model_failed"]), prompt_version: r.promptVersion });
      continue;
    }
    out.push(...applyModelOutput(batch, refs, r.data, ctx, r.promptVersion, stats));
  }
  return out;
}
