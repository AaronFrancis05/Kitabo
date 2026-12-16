// Validators for the categoriser's country-pack data (B15): categories, country rules and review policy.
// The pack holds data only (ADR-0001), so its checks live here, next to validateSmsPatterns.
// Everything is dated pack data, never code (invariant 14); amounts are minor-unit strings → bigint (invariant 3).
import { isAllowed, KINDS, type Direction, type Kind } from "@kitabo/domain";
import { z } from "zod";

export class CategoryPackError extends Error {
  override name = "CategoryPackError";
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Mirrors the DB check on `categories.code` (B04). */
export const CATEGORY_CODE = /^[a-z][a-z0-9_]{0,47}$/;
const MINOR = /^[1-9]\d{0,17}$/;
/** `account_kind` in the DB (B04). */
export const ACCOUNT_KINDS = ["mobile_money", "cash", "bank"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
/** Longest regex source a country rule may carry. */
export const RULE_REGEX_MAX = 200;

const dated = { effective_from: z.string().regex(ISO_DATE), checked: z.string().regex(ISO_DATE), source: z.string().min(1) };
const kind = z.enum(KINDS);
const code = z.string().regex(CATEGORY_CODE);
const name = z.string().refine((s) => s.trim().length >= 1 && s.trim().length <= 60, "1–60 characters");
const choice = z.strictObject({ kind, category_code: code });

const categorySchema = z.strictObject({ code, name_en: name, name_lg: name.nullable(), allowed_kinds: z.array(kind).min(1) });
const packSchema = z.strictObject({
  ...dated,
  defaults: z.strictObject({ in: choice, out: choice }),
  fee_category_code: code,
  categories: z.array(categorySchema).min(1),
});

/** One category as the categoriser sees it: the pack's, or a business's own row (B20 maps it). */
export interface CategoryDef {
  code: string;
  allowed_kinds: readonly Kind[];
  archived: boolean;
}
export interface CategoryChoice {
  kind: Kind;
  category_code: string;
}
export interface CategoryPack {
  effectiveFrom: string;
  categories: CategoryDef[];
  defaults: Record<Direction, CategoryChoice>;
  feeCategoryCode: string;
  /** The array `private.seed_categories(p_business_id, p_pack)` takes (B04). */
  seed: Array<{ code: string; name_en: string; name_lg: string | null; allowed_kinds: Kind[] }>;
}

function issues(e: z.ZodError): string {
  return e.issues.map((i) => i.path.join(".") || i.message).join(", ");
}

/** True when the category exists, isn't archived, and allows this kind in this direction. */
export function categoryAllows(categories: readonly CategoryDef[], c: CategoryChoice, direction: Direction): boolean {
  const cat = categories.find((x) => x.code === c.category_code);
  return cat !== undefined && !cat.archived && cat.allowed_kinds.includes(c.kind) && isAllowed(c.kind, direction);
}

/** Shape, unique codes, defaults that fit their direction, and a fee category that allows `fee`. */
export function validateCategoryPack(raw: unknown): CategoryPack {
  const parsed = packSchema.safeParse(raw);
  if (!parsed.success) throw new CategoryPackError(`bad category pack: ${issues(parsed.error)}`);
  const p = parsed.data;
  const seen = new Set<string>();
  for (const c of p.categories) {
    if (seen.has(c.code)) throw new CategoryPackError(`duplicate category code: ${c.code}`);
    seen.add(c.code);
  }
  const categories: CategoryDef[] = p.categories.map((c) => ({ code: c.code, allowed_kinds: c.allowed_kinds, archived: false }));
  for (const dir of ["in", "out"] as const) {
    if (!categoryAllows(categories, p.defaults[dir], dir)) {
      throw new CategoryPackError(`default for ${dir}: ${p.defaults[dir].kind}/${p.defaults[dir].category_code} is not allowed`);
    }
  }
  if (!categoryAllows(categories, { kind: "fee", category_code: p.fee_category_code }, "out")) {
    throw new CategoryPackError(`fee category ${p.fee_category_code} must exist and allow kind fee`);
  }
  return {
    effectiveFrom: p.effective_from,
    categories,
    defaults: p.defaults,
    feeCategoryCode: p.fee_category_code,
    seed: p.categories.map((c) => ({ code: c.code, name_en: c.name_en, name_lg: c.name_lg, allowed_kinds: c.allowed_kinds })),
  };
}

// ------------------------------------------------------------------ country rules

const ruleRegex = z.string().min(2).max(RULE_REGEX_MAX);
const matchSchema = z.strictObject({
  direction: z.enum(["in", "out"]),
  provider: z.string().regex(/^[a-z0-9_]{1,40}$/).optional(),
  provider_txn_type: z.string().min(1).max(60).optional(),
  kind_hint: z.enum(["transfer"]).optional(),
  /** An SMS pattern id from the same pack (sms-patterns.json). */
  sms_pattern: z.string().regex(/^[a-z0-9_]{1,64}$/).optional(),
  description: ruleRegex.optional(),
  counterparty: ruleRegex.optional(),
});
const ruleSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9_]{1,64}$/),
  match: matchSchema,
  set: z.strictObject({ kind, category_code: code, counter_account: z.enum(ACCOUNT_KINDS).nullable(), fee: choice.optional() }),
  source: z.string().min(1),
});
const rulesSchema = z.strictObject({ ...dated, rules: z.array(ruleSchema) });

export interface CountryRule {
  id: string;
  direction: Direction;
  provider: string | null;
  providerTxnType: string | null;
  kindHint: "transfer" | null;
  smsPattern: string | null;
  description: RegExp | null;
  counterparty: RegExp | null;
  set: CategoryChoice & { counter_account: AccountKind | null };
  /** How this rule files the row's fee (decision 14); null = the pack's fee category. */
  fee: CategoryChoice | null;
}

/**
 * A pack-authored regex, made safe to run on untrusted text: starts with `^`, ≤ 200 characters, no
 * backreference (`\1`, `\k<…>`) and no quantified group (`(…)*`, `(…)+`, `(…){n}`), so no nested
 * quantifier can backtrack badly. Compiled as `^(?:…)` with flags `iu`, so a top-level `|` stays anchored.
 */
export function compileRuleRegex(id: string, source: string): RegExp {
  if (!source.startsWith("^")) throw new CategoryPackError(`rule ${id}: regex must start with ^`);
  if (source.length > RULE_REGEX_MAX) throw new CategoryPackError(`rule ${id}: regex longer than ${RULE_REGEX_MAX}`);
  if (/\\[1-9]|\\k</.test(source)) throw new CategoryPackError(`rule ${id}: regex has a backreference`);
  if (/\)(?:[*+]|\{)/.test(source)) throw new CategoryPackError(`rule ${id}: regex has a quantified group`);
  try {
    return new RegExp(`^(?:${source.slice(1)})`, "iu");
  } catch {
    throw new CategoryPackError(`rule ${id}: regex does not compile`);
  }
}

/**
 * Shape, unique ids, a match beyond direction, safe regexes, a category in the pack that allows the kind,
 * a kind allowed in the rule's direction, a `counter_account` exactly when the kind is `transfer` (invariant 6),
 * a fee choice that is allowed out, and (when `smsPatternIds` is given) an `sms_pattern` that exists.
 */
export function validateCategoryRules(raw: unknown, pack: CategoryPack, smsPatternIds?: readonly string[]): CountryRule[] {
  const parsed = rulesSchema.safeParse(raw);
  if (!parsed.success) throw new CategoryPackError(`bad category rules: ${issues(parsed.error)}`);
  const seen = new Set<string>();
  return parsed.data.rules.map((r): CountryRule => {
    if (seen.has(r.id)) throw new CategoryPackError(`duplicate rule id: ${r.id}`);
    seen.add(r.id);
    const m = r.match;
    if (Object.keys(m).length < 2) throw new CategoryPackError(`rule ${r.id}: matches on direction only`);
    if (!categoryAllows(pack.categories, r.set, m.direction)) {
      throw new CategoryPackError(`rule ${r.id}: ${r.set.kind}/${r.set.category_code} is not allowed for direction ${m.direction}`);
    }
    if (r.set.fee !== undefined && !categoryAllows(pack.categories, r.set.fee, "out")) {
      throw new CategoryPackError(`rule ${r.id}: fee ${r.set.fee.kind}/${r.set.fee.category_code} is not allowed`);
    }
    if (m.sms_pattern !== undefined && smsPatternIds !== undefined && !smsPatternIds.includes(m.sms_pattern)) {
      throw new CategoryPackError(`rule ${r.id}: unknown SMS pattern ${m.sms_pattern}`);
    }
    if ((r.set.kind === "transfer") !== (r.set.counter_account !== null)) {
      throw new CategoryPackError(`rule ${r.id}: counter_account is set exactly when the kind is transfer`);
    }
    return {
      id: r.id,
      direction: m.direction,
      provider: m.provider ?? null,
      providerTxnType: m.provider_txn_type ?? null,
      kindHint: m.kind_hint ?? null,
      smsPattern: m.sms_pattern ?? null,
      description: m.description === undefined ? null : compileRuleRegex(r.id, m.description),
      counterparty: m.counterparty === undefined ? null : compileRuleRegex(r.id, m.counterparty),
      set: { kind: r.set.kind, category_code: r.set.category_code, counter_account: r.set.counter_account },
      fee: r.set.fee ?? null,
    };
  });
}

// ------------------------------------------------------------------ review policy

const minor = z.string().regex(MINOR);
const policySchema = z.strictObject({
  ...dated,
  currency: z.string().regex(/^[A-Z]{3}$/),
  new_counterparty_review_above_minor: minor,
  sanity_ceiling_minor: minor,
  big_and_odd: z.strictObject({ multiple_of_p95_90d: z.int().min(1).max(100), floor_minor: minor }),
});

export interface ReviewPolicy {
  effectiveFrom: string;
  /** The thresholds below are in this currency; another currency triggers the conservative path (B15 plan). */
  currency: string;
  newCounterpartyReviewAboveMinor: bigint;
  sanityCeilingMinor: bigint;
  bigAndOddMultiple: bigint;
  bigAndOddFloorMinor: bigint;
}

/** Shape, positive minor-unit strings, and a ceiling above the other thresholds. */
export function validateReviewPolicy(raw: unknown): ReviewPolicy {
  const parsed = policySchema.safeParse(raw);
  if (!parsed.success) throw new CategoryPackError(`bad review policy: ${issues(parsed.error)}`);
  const p = parsed.data;
  const policy: ReviewPolicy = {
    effectiveFrom: p.effective_from,
    currency: p.currency,
    newCounterpartyReviewAboveMinor: BigInt(p.new_counterparty_review_above_minor),
    sanityCeilingMinor: BigInt(p.sanity_ceiling_minor),
    bigAndOddMultiple: BigInt(p.big_and_odd.multiple_of_p95_90d),
    bigAndOddFloorMinor: BigInt(p.big_and_odd.floor_minor),
  };
  if (policy.sanityCeilingMinor <= policy.newCounterpartyReviewAboveMinor || policy.sanityCeilingMinor <= policy.bigAndOddFloorMinor) {
    throw new CategoryPackError("review policy: the sanity ceiling must be above the other thresholds");
  }
  return policy;
}
