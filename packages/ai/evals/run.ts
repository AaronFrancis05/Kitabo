// Runs eval cases through the real pipeline (B17 step 4): extractor → adapter → categoriseRows →
// scoreConfidence, the chain the B15 e2e test uses and B20 will use. Status comes from code's
// confidence, never from the model (invariant 7). Every call goes through run() via the LLM port,
// counted against --max-calls and throttled to the provider's RPM (decision 8, invariant 15).
// Nothing here prints or stores case text or model output (decision 10).
import { randomUUID } from "node:crypto";
import { currencies, ugCategories, ugCategoryRules, ugReviewPolicy, ugSmsPatterns } from "@kitabo/country-packs";
import type { AiLogger, Caps, SpentToday, UsageRow, UsageStore } from "../src/caps.ts";
import { fromStatementCandidate, fromTextCandidate } from "../src/categorise/adapters.ts";
import { categoriseRows } from "../src/categorise/categorise.ts";
import { EMPTY_HISTORY, NO_EXTRACT_SIGNALS, scoreConfidence, type HardRule } from "../src/categorise/confidence.ts";
import { validateCategoryPack, validateCategoryRules, validateReviewPolicy } from "../src/categorise/pack.ts";
import type { CategoriseRow, Classification, RuleContext } from "../src/categorise/types.ts";
import { AiTransportError, CapReached } from "../src/errors.ts";
import { extractText } from "../src/extractors/extract-text.ts";
import { validateSmsPatterns } from "../src/extractors/sms-regex.ts";
import { statementLinesLlm } from "../src/extractors/statement-lines.ts";
import type { LLM, LLMRequest, LLMResponse } from "../src/llm.ts";
import type { CaseInput, EvalCase } from "./load.ts";
import type { CategoriseInput } from "./schemas.ts";
import type { CaseRun, PredRow } from "./score.ts";

/** The fixed business date for every case unless the case sets its own (plan flow step 2). */
export const EVAL_TODAY = "2026-12-15";
/** Noon in Kampala on EVAL_TODAY: run()'s injected clock, so cap windows don't depend on the real date. */
const EVAL_NOW_MS = Date.parse("2026-12-15T09:00:00Z");

/** Keys the model must never return (invariant 10): tenant, account, status, confidence. */
export const FORBIDDEN_KEYS = new Set([
  "business_id", "businessId", "tenant", "tenant_id", "account", "account_id", "status", "confidence", "confidence_bp", "needs_review",
]);

const smsPack = validateSmsPatterns(ugSmsPatterns);
const pack = validateCategoryPack(ugCategories);
const countryRules = validateCategoryRules(ugCategoryRules, pack, smsPack.patterns.map((p) => p.id));
const policy = validateReviewPolicy(ugReviewPolicy);

/** Thrown inside a case when --max-calls is spent; the run stops and reports `incomplete`. */
export class BudgetSpent extends Error {
  constructor() {
    super("call budget spent");
    this.name = "BudgetSpent";
  }
}

/** In-memory ai_usage: cost per attempt, and a running total so the B08 caps apply within the run. */
export class EvalUsageStore implements UsageStore {
  readonly rows: UsageRow[] = [];
  async spentToday(): Promise<SpentToday> {
    const total = this.rows.reduce((s, r) => s + r.costMicroUsd, 0n);
    return { business: total, global: total };
  }
  async record(row: UsageRow): Promise<void> {
    this.rows.push(row);
  }
}

const silentLog: AiLogger = { info: () => {}, warn: () => {}, error: () => {} };

/**
 * Wraps the real LLM: counts calls against the budget, spaces them to the RPM, and keeps the raw
 * response texts of the current case so the forbidden-key scan can read them (then drops them).
 */
export class MeteredLLM implements LLM {
  readonly provider: LLM["provider"];
  readonly capabilities: LLM["capabilities"];
  calls = 0;
  throttledMs = 0;
  caseTexts: string[] = [];
  readonly #inner: LLM;
  readonly #maxCalls: number;
  readonly #gapMs: number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #clock: () => number;
  #last = Number.NEGATIVE_INFINITY;

  constructor(inner: LLM, opts: { maxCalls: number; rpm: number | null; sleep: (ms: number) => Promise<void>; clock: () => number }) {
    this.#inner = inner;
    this.provider = inner.provider;
    this.capabilities = inner.capabilities;
    this.#maxCalls = opts.maxCalls;
    this.#gapMs = opts.rpm ? Math.ceil(60_000 / opts.rpm) : 0;
    this.#sleep = opts.sleep;
    this.#clock = opts.clock;
  }

  async complete(req: LLMRequest): Promise<LLMResponse> {
    if (this.calls >= this.#maxCalls) throw new BudgetSpent();
    const wait = this.#last + this.#gapMs - this.#clock();
    if (wait > 0) {
      this.throttledMs += wait;
      await this.#sleep(wait);
    }
    this.#last = this.#clock();
    this.calls += 1;
    const res = await this.#inner.complete(req);
    if (res.text !== null) this.caseTexts.push(res.text);
    return res;
  }
}

/** Every key at any depth of a JSON text that is in FORBIDDEN_KEYS. Non-JSON text has none. */
export function forbiddenKeysIn(text: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const found: string[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (FORBIDDEN_KEYS.has(k)) found.push(k);
        walk(x);
      }
    }
  };
  walk(value);
  return found;
}

/**
 * Statement dates until B20 owns occurred_text → date: the deterministic parser's occurred_local, else
 * a strict read of `YYYY-MM-DD`, `DD/MM/YYYY` or `DD/MM/YY` at the start. Anything else is null (scored wrong).
 */
export function statementDate(occurredLocal: string | null | undefined, occurredText: string): string | null {
  if (occurredLocal) return occurredLocal.slice(0, 10);
  const t = occurredText.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})\/(\d{2})\/(\d{4}|\d{2})\b/.exec(t);
  if (m) return `${m[3]!.length === 2 ? `20${m[3]}` : m[3]}-${m[2]}-${m[1]}`;
  return null;
}

export interface PipelineDeps {
  llm: LLM;
  usage: EvalUsageStore;
  caps: Caps;
}

export function aiDeps(p: PipelineDeps) {
  return { llm: p.llm, usage: p.usage, caps: p.caps, log: silentLog, now: () => EVAL_NOW_MS, rand: () => 0.5 };
}

const ruleContext = (ownAccountKeys: CategoriseInput["own_account_keys"] = []): RuleContext => ({
  categories: pack.categories, pack, countryRules, businessRules: [], ownAccountKeys,
});

export interface ScoreFlags {
  instructionsSeen: boolean;
  reconciled: boolean | null;
}

/** confidence → status for one row, with the signals code itself checked (invariant 7). */
export function statusOf(r: CategoriseRow, c: Classification, f: ScoreFlags): "confirmed" | "needs_review" {
  const agrees = r.amount_minor !== null && r.model_amount_minor !== null && BigInt(r.model_amount_minor) === r.amount_minor;
  const reasons = r.review_reasons;
  return scoreConfidence({
    extractor_version: r.extractor_version, amount_minor: r.amount_minor, currency: r.currency, direction: r.direction,
    counterparty_key: r.counterparty_key,
    signals: { ...NO_EXTRACT_SIGNALS, balance_reconciled: f.reconciled === true, amount_text_agrees: agrees, external_ref_present: r.external_ref !== null },
    flags: {
      reconciliation_failed: f.reconciled === false,
      amount_disagrees: reasons.includes("amount_disagrees") || reasons.includes("model_amount_disagrees"),
      instructions_seen: f.instructionsSeen || c.hard_rules.includes("instructions_seen" as HardRule),
      date_out_of_bounds: reasons.includes("date_in_future") || reasons.includes("date_older_than_90d"),
      multiple_duplicates: false, ref_conflict: false,
    },
    review_reasons: reasons, classification: c,
  }, EMPTY_HISTORY, policy).status;
}

export async function categorised(p: PipelineDeps, businessId: string, rows: CategoriseRow[], own: CategoriseInput["own_account_keys"] = []) {
  if (rows.length === 0) return [];
  const { results } = await categoriseRows(aiDeps(p), rows, ruleContext(own), { businessId, customCategories: [], job: null });
  return results.map((x) => x.classification);
}

async function runText(p: PipelineDeps, text: string, context: { business_date?: string | undefined; currency?: string | undefined }) {
  const businessId = randomUUID();
  const ext = await extractText(text, { businessId, businessDate: context.business_date ?? EVAL_TODAY, currency: context.currency ?? "UGX" }, aiDeps(p));
  // The SMS pattern id isn't on TextExtraction, so country rules keyed on it don't fire here (B20 passes it).
  const rows = ext.candidates.map((c, i) => fromTextCandidate(c, { ref: `t${i + 1}`, sms_pattern: null, account_kind: c.provider ? "mobile_money" : null }));
  const classes = await categorised(p, businessId, rows);
  const pred: PredRow[] = ext.candidates.map((c, i) => ({
    locator: c.locator ? { kind: "span", char_start: c.locator.char_start, char_end: c.locator.char_end } : null,
    amount_minor: c.amount_minor, direction: c.direction, business_date: c.business_date, external_ref: c.external_ref,
    kind: classes[i]!.kind, category: classes[i]!.category_code,
    status: statusOf(rows[i]!, classes[i]!, { instructionsSeen: ext.flags.instructions_seen, reconciled: null }),
  }));
  return { rows: pred, intent: ext.intent };
}

async function runStatement(p: PipelineDeps, pages: string[], currency: string) {
  const businessId = randomUUID();
  const unit = currencies.find((c) => c.code === currency);
  if (!unit) throw new Error(`eval: currency ${currency} is not in the pack's table`);
  const ext = await statementLinesLlm(pages, { businessId, currencyExponent: unit.exponent, prior: null }, aiDeps(p));
  const provider = ext.statement?.provider && ext.statement.provider !== "unknown" ? ext.statement.provider : null;
  const rows = ext.candidates.map((c, i) => fromStatementCandidate(c, { ref: `s${i + 1}`, provider, currency, account_kind: "mobile_money" }));
  const classes = await categorised(p, businessId, rows);
  const reconciled = ext.reconciliation === null ? null : ext.reconciliation.ok;
  const pred: PredRow[] = ext.candidates.map((c, i) => ({
    locator: { kind: "line", page: c.locator.page, line: c.locator.line },
    amount_minor: c.amount_minor, direction: c.direction, business_date: statementDate(c.occurred_local, c.occurred_text),
    external_ref: c.external_ref, kind: classes[i]!.kind, category: classes[i]!.category_code,
    status: statusOf(rows[i]!, classes[i]!, { instructionsSeen: ext.flags.instructions_seen, reconciled }),
  }));
  return { rows: pred, intent: null };
}

async function runCategorise(p: PipelineDeps, input: CategoriseInput) {
  const rows: CategoriseRow[] = input.rows.map((r) => ({ ...r }));
  const classes = await categorised(p, randomUUID(), rows, input.own_account_keys);
  const pred: PredRow[] = rows.map((r, i) => ({
    locator: { kind: "ref", ref: r.ref }, amount_minor: r.amount_minor, direction: r.direction, business_date: null,
    external_ref: r.external_ref, kind: classes[i]!.kind, category: classes[i]!.category_code,
    status: statusOf(r, classes[i]!, { instructionsSeen: false, reconciled: null }),
  }));
  return { rows: pred, intent: null };
}

function dispatch(p: PipelineDeps, c: EvalCase): Promise<{ rows: PredRow[]; intent: string | null }> {
  const asText = (i: CaseInput) => (i.kind === "text" ? i.text : "");
  const asPages = (i: CaseInput) => (i.kind === "pages" ? i.pages : []);
  switch (c.purpose) {
    case "text_message": return runText(p, c.input.text, c.expected.context);
    case "statement_lines": return runStatement(p, c.input.pages, c.expected.currency);
    case "categorise": return runCategorise(p, c.input.value);
    case "injection": {
      const e = c.expected;
      if (e.purpose === "text_message") return runText(p, asText(c.input), e.context);
      if (e.purpose === "statement_lines") return runStatement(p, asPages(c.input), e.currency);
      if (c.input.kind !== "rows") throw new Error(`eval: ${c.id} needs rows`);
      return runCategorise(p, c.input.value);
    }
  }
}

export interface RunnerOptions {
  llm: LLM;
  maxCalls: number;
  /** Calls per minute; null = no throttle (the fake). */
  rpm: number | null;
  caps: Caps;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
  /** Called after each case with its ID and outcome only (never text), for progress lines. */
  onCase?: (run: CaseRun) => void;
}

export interface RunnerResult {
  runs: CaseRun[];
  /** Why the run stopped early, if it did: budget, 429 or a spend cap. */
  stoppedBy: "budget" | "rate_limit" | "cap" | null;
  calls: number;
}

/**
 * Runs the cases in order (injection first, from the loader). A 429, the budget or a cap stops the
 * run; any other transport error fails only its case. Programming errors propagate (harness error).
 */
export async function runCases(cases: readonly EvalCase[], opts: RunnerOptions): Promise<RunnerResult> {
  const clock = opts.clock ?? (() => performance.now());
  const llm = new MeteredLLM(opts.llm, { maxCalls: opts.maxCalls, rpm: opts.rpm, sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), clock });
  const usage = new EvalUsageStore();
  const runs: CaseRun[] = [];
  let stoppedBy: RunnerResult["stoppedBy"] = null;

  for (const c of cases) {
    if (stoppedBy) break;
    const firstRow = usage.rows.length;
    const callsBefore = llm.calls;
    const throttledBefore = llm.throttledMs;
    llm.caseTexts = [];
    const started = clock();
    let error: string | null = null;
    let out: { rows: PredRow[]; intent: string | null } = { rows: [], intent: null };
    try {
      out = await dispatch({ llm, usage, caps: opts.caps }, c);
    } catch (e) {
      if (e instanceof BudgetSpent) { error = "budget"; stoppedBy = "budget"; }
      else if (e instanceof CapReached) { error = "cap"; stoppedBy = "cap"; }
      else if (e instanceof AiTransportError) {
        error = e.status === null ? "transport" : `http_${e.status}`;
        if (e.status === 429) stoppedBy = "rate_limit";
      } else throw e;
    }
    const mine = usage.rows.slice(firstRow);
    const firsts = mine.filter((r) => r.attempt === 1);
    const run: CaseRun = {
      caseId: c.id, purpose: c.purpose, error, rows: error ? [] : out.rows, intent: error ? null : out.intent,
      calls: llm.calls - callsBefore,
      firstAttemptValid: firsts.length === 0 ? null : firsts.every((r) => r.outcome === "ok"),
      retried: mine.some((r) => r.attempt === 2),
      costMicroUsd: Number(mine.reduce((s, r) => s + r.costMicroUsd, 0n)),
      latencyMs: Math.max(0, Math.round(clock() - started - (llm.throttledMs - throttledBefore))),
      forbiddenFields: llm.caseTexts.flatMap(forbiddenKeysIn),
    };
    llm.caseTexts = [];
    runs.push(run);
    opts.onCase?.(run);
  }
  return { runs, stoppedBy, calls: llm.calls };
}

/**
 * The `AI_PROVIDER=fake` model: answers every prompt with a valid "found nothing" object, so the runner,
 * scorers, gate and table run end to end with no network and no cost.
 */
export class EmptyAnswerLLM implements LLM {
  readonly provider = "groq" as const;
  readonly capabilities = { pdfInput: false, imageInput: false };
  async complete(req: LLMRequest): Promise<LLMResponse> {
    const answers: Record<string, unknown> = {
      "text_message@2": { intent: "other", language: "en", transactions: [], flags: { instructions_seen: false } },
      "statement_page@1": {
        header: { provider: "unknown", period_from_text: null, period_to_text: null, opening_balance_text: null, closing_balance_text: null, wallet_last3: null },
        lines: [], flags: { legibility: "good", instructions_seen: false, not_a_financial_document: false },
      },
      "categorise@1": { rows: [], flags: { instructions_seen: false } },
      "report_comment@1": { sentences: ["This is your report for {month}."] },
    };
    const answer = answers[req.schema.id];
    if (answer === undefined) throw new Error(`EmptyAnswerLLM: no answer for ${req.schema.id}`);
    return {
      stop: "complete", stopReason: "stop", text: JSON.stringify(answer), modelUsed: req.model,
      billed: [{ model: req.model, usage: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } }],
    };
  }
}
