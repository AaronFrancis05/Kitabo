// Presumptive-tax estimate (domain.md §12; invariants 3, 4, 14). Pure and figure-free: every band,
// rate and ceiling comes from a country-pack rule file passed in. No band literal lives here.
// Every result carries the label "estimate_not_tax_advice".
import { daysInclusive, fiscalYear, parseBusinessDate, type BusinessDate } from "./dates.ts";
import { currencyCode, CurrencyMismatch, divRound, money, type CurrencyCode, type Money } from "./money.ts";

// ---- Rule files -------------------------------------------------------------------------------

/** A band as it sits in tax.json (JSON numbers, validated once into bigint). */
export type RawBandWithRecords = { over: number; upto: number; base: number; rate_bp: number };
export type RawBandWithoutRecords = { over: number; upto: number; amount: number };
export type RawTaxRuleSet = {
  regime: "presumptive";
  effective_from: string;
  source: string;
  checked: string;
  verified: boolean;
  currency: string;
  fiscal_year_start: string;
  ceiling_minor: number;
  with_records: RawBandWithRecords[];
  without_records: RawBandWithoutRecords[];
};

export type BandWithRecords = { over: bigint; upto: bigint; base: bigint; rateBp: bigint };
export type BandWithoutRecords = { over: bigint; upto: bigint; amount: bigint };
export type TaxRuleSet = {
  regime: "presumptive";
  effectiveFrom: BusinessDate;
  source: string;
  checked: BusinessDate;
  verified: boolean;
  currency: CurrencyCode;
  fiscalYearStart: string;
  ceiling: bigint;
  withRecords: readonly BandWithRecords[];
  withoutRecords: readonly BandWithoutRecords[];
};

export class TaxRulesError extends Error {
  constructor(where: string, problem: string) {
    super(`tax rules ${where}: ${problem}`);
    this.name = "TaxRulesError";
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function int(v: unknown, where: string): bigint {
  // JSON numbers are converted once, here, and only when exactly representable (V37).
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) {
    throw new TaxRulesError(where, `expected a safe non-negative integer, got ${JSON.stringify(v)}`);
  }
  return BigInt(v);
}

function str(v: unknown, where: string): string {
  if (typeof v !== "string" || v.trim() === "") throw new TaxRulesError(where, "expected a non-empty string");
  return v;
}

function date(v: unknown, where: string): BusinessDate {
  try {
    return parseBusinessDate(str(v, where));
  } catch {
    throw new TaxRulesError(where, `expected a YYYY-MM-DD date, got ${JSON.stringify(v)}`);
  }
}

function checkBands(bands: readonly { over: bigint; upto: bigint }[], ceiling: bigint, where: string): void {
  if (bands.length === 0) throw new TaxRulesError(where, "no bands");
  bands.forEach((b, i) => {
    if (b.over >= b.upto) throw new TaxRulesError(`${where}[${i}]`, "over must be < upto");
    const prev = bands[i - 1];
    if (i === 0 && b.over !== 0n) throw new TaxRulesError(`${where}[0]`, "the first band must start at 0");
    if (prev && b.over !== prev.upto) throw new TaxRulesError(`${where}[${i}]`, "bands must be sorted and contiguous");
  });
  if (bands[bands.length - 1]!.upto !== ceiling) throw new TaxRulesError(where, "the last band must end at ceiling_minor");
}

function validateSet(raw: unknown, i: number): TaxRuleSet {
  const at = `[${i}]`;
  if (!isObject(raw)) throw new TaxRulesError(at, "expected an object");
  if (raw.regime !== "presumptive") throw new TaxRulesError(`${at}.regime`, 'expected "presumptive"');
  if (typeof raw.verified !== "boolean") throw new TaxRulesError(`${at}.verified`, "expected a boolean");
  const fyStart = str(raw.fiscal_year_start, `${at}.fiscal_year_start`);
  try {
    fiscalYear(parseBusinessDate("2001-01-01"), fyStart);
  } catch {
    throw new TaxRulesError(`${at}.fiscal_year_start`, `bad MM-DD ${JSON.stringify(fyStart)}`);
  }
  let currency: CurrencyCode;
  try {
    currency = currencyCode(str(raw.currency, `${at}.currency`));
  } catch {
    throw new TaxRulesError(`${at}.currency`, "expected an ISO 4217 code");
  }
  const ceiling = int(raw.ceiling_minor, `${at}.ceiling_minor`);
  if (!Array.isArray(raw.with_records) || !Array.isArray(raw.without_records)) {
    throw new TaxRulesError(at, "with_records and without_records must be arrays");
  }

  const withRecords = raw.with_records.map((b: unknown, j): BandWithRecords => {
    const w = `${at}.with_records[${j}]`;
    if (!isObject(b)) throw new TaxRulesError(w, "expected an object");
    const rateBp = int(b.rate_bp, `${w}.rate_bp`);
    if (rateBp > 10_000n) throw new TaxRulesError(`${w}.rate_bp`, "a rate above 100% is not plausible");
    return { over: int(b.over, `${w}.over`), upto: int(b.upto, `${w}.upto`), base: int(b.base, `${w}.base`), rateBp };
  });
  const withoutRecords = raw.without_records.map((b: unknown, j): BandWithoutRecords => {
    const w = `${at}.without_records[${j}]`;
    if (!isObject(b)) throw new TaxRulesError(w, "expected an object");
    return { over: int(b.over, `${w}.over`), upto: int(b.upto, `${w}.upto`), amount: int(b.amount, `${w}.amount`) };
  });
  checkBands(withRecords, ceiling, `${at}.with_records`);
  checkBands(withoutRecords, ceiling, `${at}.without_records`);

  // Continuity (domain.md §16.9): each band's base is exactly the previous band's tax at its upper edge.
  withRecords.forEach((b, j) => {
    const prev = withRecords[j - 1];
    if (!prev) return;
    const expected = prev.base + divRound((prev.upto - prev.over) * prev.rateBp, 10_000n, "half_up");
    if (b.base !== expected) {
      throw new TaxRulesError(`${at}.with_records[${j}].base`, `discontinuous: is ${b.base}, the band below ends at ${expected}`);
    }
  });
  withoutRecords.forEach((b, j) => {
    const prev = withoutRecords[j - 1];
    if (prev && b.amount < prev.amount) throw new TaxRulesError(`${at}.without_records[${j}].amount`, "must not decrease");
  });

  return {
    regime: "presumptive",
    effectiveFrom: date(raw.effective_from, `${at}.effective_from`),
    source: str(raw.source, `${at}.source`),
    checked: date(raw.checked, `${at}.checked`),
    verified: raw.verified,
    currency,
    fiscalYearStart: fyStart,
    ceiling,
    withRecords,
    withoutRecords,
  };
}

/** Validates a whole tax.json: an array of rule sets, strictly ascending by effective_from. */
export function validateTaxRules(raw: unknown): TaxRuleSet[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new TaxRulesError("", "expected a non-empty array of rule sets");
  const sets = raw.map(validateSet);
  sets.forEach((s, i) => {
    const prev = sets[i - 1];
    if (prev && s.effectiveFrom <= prev.effectiveFrom) throw new TaxRulesError(`[${i}].effective_from`, "must be strictly ascending");
    if (prev && s.fiscalYearStart !== prev.fiscalYearStart) throw new TaxRulesError(`[${i}].fiscal_year_start`, "must match the other sets");
    if (prev && s.currency !== prev.currency) throw new TaxRulesError(`[${i}].currency`, "must match the other sets");
  });
  return sets;
}

/** The latest rule set in force at the start of the fiscal year, or no_rules (never a guess). */
export function pickRules(
  sets: readonly TaxRuleSet[],
  fyStart: BusinessDate,
): { ok: true; rules: TaxRuleSet } | { ok: false; reason: "no_rules" } {
  let picked: TaxRuleSet | undefined;
  for (const s of sets) if (s.effectiveFrom <= fyStart && (!picked || s.effectiveFrom > picked.effectiveFrom)) picked = s;
  return picked ? { ok: true, rules: picked } : { ok: false, reason: "no_rules" };
}

/** Index of the band with over < t ≤ upto (Q2). Turnover ≤ 0 falls in the first band. */
export function selectBand(bands: readonly { over: bigint; upto: bigint }[], t: bigint): number {
  if (t <= 0n) return 0;
  const i = bands.findIndex((b) => b.over < t && t <= b.upto);
  if (i < 0) throw new RangeError(`turnover ${t} is outside the bands`);
  return i;
}

/** Tax with records at turnover t: base + half_up((t − over) × rate_bp / 10000) (§12, Q3). */
export function taxWithRecords(rules: TaxRuleSet, t: bigint): bigint {
  if (t <= 0n) return 0n;
  const b = rules.withRecords[selectBand(rules.withRecords, t)]!;
  return b.base + divRound((t - b.over) * b.rateBp, 10_000n, "half_up");
}

export function taxWithoutRecords(rules: TaxRuleSet, t: bigint): bigint {
  if (t <= 0n) return 0n;
  return rules.withoutRecords[selectBand(rules.withoutRecords, t)]!.amount;
}

// ---- Estimate ---------------------------------------------------------------------------------

export const TAX_LABEL = "estimate_not_tax_advice" as const;
export const MIN_DAYS_FOR_ESTIMATE = 30;

export type TaxEstimateInput = {
  /** Net sale turnover from the later of FY start and the first transaction, to asOf (may be ≤ 0). */
  turnoverToDate: Money;
  /** The business date the estimate is for. */
  asOf: BusinessDate;
  /** The business's first transaction date, or null if unknown. */
  firstTxDate: BusinessDate | null;
  /** All validated rule sets of the country pack; the one in force for the FY is picked. */
  rules: readonly TaxRuleSet[];
};

type Common = {
  label: typeof TAX_LABEL;
  fiscalYear: string;
  daysElapsed: number;
  tToDate: Money;
};
type RuleInfo = { ruleEffectiveFrom: BusinessDate; source: string; verified: boolean };

export type TaxEstimate =
  | ({ kind: "no_rules" } & Common)
  | ({ kind: "too_early" } & Common & RuleInfo)
  | ({ kind: "above_ceiling"; tProj: Money; ceiling: Money } & Common & RuleInfo)
  | ({
      kind: "ok";
      tProj: Money;
      band: { over: Money; upto: Money };
      withRecords: Money;
      withoutRecords: Money;
      /** without − with: what keeping records saves. Never negative for a sane rule file. */
      saving: Money;
      /** "Q15" while the mid-year-start treatment is an open question. */
      assumptions: string[];
    } & Common &
      RuleInfo);

/**
 * T_proj = T_to_date × fy_days ÷ days_elapsed, rounded half_up (ADR-0008 §5). days_elapsed counts
 * inclusively from the later of the FY start and the first transaction (Q15 default) to asOf.
 * On the FY's last day the year is complete, so T_proj = T_to_date. The tax is never pro-rated.
 */
export function estimateTax(input: TaxEstimateInput): TaxEstimate {
  const { turnoverToDate: tToDate, asOf, firstTxDate, rules: sets } = input;
  const first = sets[0];
  if (!first) throw new RangeError("No tax rule sets");
  const fy = fiscalYear(asOf, first.fiscalYearStart);
  if (firstTxDate !== null && firstTxDate > asOf) throw new RangeError(`firstTxDate ${firstTxDate} is after asOf ${asOf}`);
  const midYearStart = firstTxDate !== null && firstTxDate > fy.start;
  const periodStart = midYearStart ? firstTxDate : fy.start;
  const daysElapsed = daysInclusive(periodStart, asOf);
  const common: Common = { label: TAX_LABEL, fiscalYear: fy.label, daysElapsed, tToDate };

  const picked = pickRules(sets, fy.start);
  if (!picked.ok) return { kind: "no_rules", ...common };
  const r = picked.rules;
  if (tToDate.currency !== r.currency) throw new CurrencyMismatch(tToDate.currency, r.currency);
  const info: RuleInfo = { ruleEffectiveFrom: r.effectiveFrom, source: r.source, verified: r.verified };

  const yearComplete = asOf >= fy.end;
  if (!yearComplete && daysElapsed < MIN_DAYS_FOR_ESTIMATE) return { kind: "too_early", ...common, ...info };

  const tProj = yearComplete ? tToDate.minor : divRound(tToDate.minor * BigInt(fy.days), BigInt(daysElapsed), "half_up");
  const m = (minor: bigint) => money(minor, r.currency);
  if (tProj > r.ceiling) return { kind: "above_ceiling", tProj: m(tProj), ceiling: m(r.ceiling), ...common, ...info };

  const bandIndex = selectBand(r.withRecords, tProj);
  const band = r.withRecords[bandIndex]!;
  const withRecords = taxWithRecords(r, tProj);
  const withoutRecords = taxWithoutRecords(r, tProj);
  return {
    kind: "ok",
    tProj: m(tProj),
    band: { over: m(band.over), upto: m(band.upto) },
    withRecords: m(withRecords),
    withoutRecords: m(withoutRecords),
    saving: m(withoutRecords - withRecords),
    assumptions: midYearStart && !yearComplete ? ["Q15"] : [],
    ...common,
    ...info,
  };
}
